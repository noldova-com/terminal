/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalLinePage, TerminalLineRange, type TerminalAttachment, type TerminalSize } from "@noldova/terminal.protocol";
import { Terminal, type IBuffer, type IBufferLine, type IMarker, type IModes } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import { DrawnPage } from "../models/drawn-page.ts";
import { LinePlace } from "../models/line-place.ts";
import type { SelectedRows } from "../models/selected-rows.ts";
import { StoredLinePlace } from "../models/stored-line-place.ts";
import { StoredLinesWindow } from "../models/stored-lines-window.ts";
import type { LineText } from "../types/line-text.ts";
import type { CommandColoring } from "./command-coloring.ts";
import { PaneSelection } from "./pane-selection.ts";
import type { TerminalConnection } from "./terminal-connection.ts";
import { TerminalLineEncoder } from "./terminal-line-encoder.ts";

export class TerminalPager {
  private readonly terminal: Terminal;
  private readonly onReset: (size: TerminalSize) => void;
  private readonly log: (message: string) => void;
  private readonly pages: number;
  private readonly coloring: CommandColoring | null;
  private readonly selection: PaneSelection;
  private readonly window: StoredLinesWindow;
  private drawnPages: readonly DrawnPage[] = [];
  private drawPagesAsync: ((attachment: TerminalAttachment, missed: string) => Promise<void>) | null = null;
  private drawing: Promise<void> = Promise.resolve();
  private followed: TerminalLineRange | null = null;
  private held: (() => void)[] | null = [];
  private waiting: (() => void)[] | null = null;
  private isLoaded: boolean = false;
  private isAttached: boolean = true;
  private isRebuilding: boolean = false;
  private isReturning: boolean = false;
  /** The runtime's text changed while the terminal was drawn anew, so it has to be drawn again. */
  private isOutdated: boolean = false;
  /** The normal screen's first row; it's gone once the terminal had more lines than it keeps, and undefined while only the alternate screen was drawn. */
  private top: IMarker | undefined = undefined;
  /** The first row the runtime's screen was drawn at below stored pages, or null when it was drawn alone, from the top. */
  private seam: IMarker | null = null;
  /** The number of the stored line that row became, once the runtime stored it. */
  private seamLine: number = 0;
  /** The output that waits while it is decided whether the live screen stays. */
  private paused: (() => void)[] | null = null;

  public readonly connection: TerminalConnection;

  public constructor(terminal: Terminal, connection: TerminalConnection, onReset: (size: TerminalSize) => void,
    log: (message: string) => void, pages: number, coloring: CommandColoring | null = null,
    selection: PaneSelection = new PaneSelection(terminal)) {
    this.terminal = terminal;
    this.connection = connection;
    this.onReset = onReset;
    this.log = log;
    this.pages = pages;
    this.coloring = coloring;
    this.selection = selection;
    this.window = new StoredLinesWindow(pages, new TerminalLineRange(0, 0));
    terminal.buffer.onBufferChange(t => {
      if (t.type !== Resources.alternateBuffer && Object.isUndefined(this.top) && !connection.isClosed)
        this.markTop();
    });
  }

  /** Draws the screen of an attach; `missed` is the output between what the terminal shows and that screen. */
  public drawAsync(attachment: TerminalAttachment, isRecovering: boolean, missed: string): Promise<void> {
    const drawPagesAsync: ((attachment: TerminalAttachment, missed: string) => Promise<void>) | null = this.drawPagesAsync;
    this.drawPagesAsync = null;
    return this.queueAsync(() => this.drawNowAsync(drawPagesAsync, attachment, isRecovering, missed));
  }

  public write(data: string, written: () => void): void {
    if (!this.isAttached)
      written();
    else if (Object.isNull(this.paused))
      this.terminal.write(data, written);
    else
      this.paused.push(() => this.write(data, written));
  }

  public get isLive(): boolean {
    return this.isAttached;
  }

  public follow(stored: TerminalLineRange): void {
    if (this.isRebuilding)
      this.followed = stored;
    else
      this.window.follow(stored);
  }

  public type(data: string): void {
    const isReport: boolean = Resources.terminalReport.test(data);
    if (!isReport)
      this.selection.forget();
    if (!Object.isNull(this.waiting)) {
      this.waiting.push(() => this.type(data));
      return;
    }
    if (!Object.isNull(this.held) && this.held.length > 0) {
      this.held.push(() => this.type(data));
      return;
    }
    this.connection.input(data);
    if (isReport)
      return;
    // Typing goes to the bottom, also while the terminal is drawn anew.
    this.isReturning = !this.isAttached || this.isRebuilding;
    if (!this.isAttached && !this.isRebuilding)
      void this.extendAsync(() => this.comeBackAsync(), true);
  }

  public paste(text: string): void {
    this.selection.forget();
    if (!Object.isNull(this.waiting))
      this.waiting.push(() => this.terminal.paste(text));
    else if (!this.isAttached) {
      this.waiting = [() => this.terminal.paste(text)];
      this.isReturning = true;
      if (!this.isRebuilding)
        void this.extendAsync(() => this.comeBackAsync(), true);
    }
    else
      this.sendOrHold(() => this.terminal.paste(text));
  }

  public scroll(viewportY: number): void {
    if (!this.isLoaded || this.isRebuilding || this.terminal.buffer.active.type === Resources.alternateBuffer)
      return;
    // Drawing the terminal anew would end the person's drag, so the lines wait for its end.
    if (this.selection.isDragged)
      return;
    // Lines it shows may have been dropped since, which the note at the top then says.
    if (viewportY === 0 && (this.window.hasOlder || this.isAttached && this.top?.isDisposed === true || this.drawnPages.some(t => t.page.start < this.window.first)))
      void this.extendAsync(() => this.extendUpAsync());
    else if (!this.isAttached && viewportY >= this.terminal.buffer.active.baseY)
      void this.extendAsync(() => this.extendDownAsync());
  }

  /** Draws the terminal anew as the runtime has it now. */
  public redraw(): void {
    if (this.isRebuilding)
      this.isOutdated = true;
    else if (this.isLoaded) {
      this.isReturning = true;
      void this.extendAsync(() => this.comeBackAsync(), true);
    }
  }

  /** Runs one drawing after another, so that none writes into the terminal another one reset. */
  private queueAsync<T>(draw: () => Promise<T>): Promise<T> {
    const drawing: Promise<T> = this.drawing.then(draw);
    this.drawing = drawing.then(() => undefined, () => undefined);
    return drawing;
  }

  private async drawNowAsync(drawPagesAsync: ((attachment: TerminalAttachment, missed: string) => Promise<void>) | null, attachment: TerminalAttachment,
    isRecovering: boolean, missed: string): Promise<void> {
    if (isRecovering && this.window.pages.length > 0 && this.terminal.buffer.active.viewportY < this.terminal.buffer.active.baseY) {
      this.window.follow(attachment.stored);
      this.isAttached = false;
      return;
    }
    if (!Object.isNull(drawPagesAsync)) {
      try {
        await drawPagesAsync(attachment, missed);
        return;
      }
      catch (error) {
        this.isReturning = false;
        this.log(Resources.formatPagingFailed(error));
      }
    }
    this.isLoaded = false;
    await this.writeAsync(String.empty);
    const selected: SelectedRows | null = this.selection.read();
    const end: number = this.cursorRow();
    this.window.reset(attachment.stored);
    this.onReset(attachment.size);
    this.coloring?.clear();
    this.restoreModes(attachment);
    this.keepRows(0);
    this.forgetPages();
    this.markSeam(null, attachment.stored.end);
    this.terminal.write(attachment.snapshot + attachment.pending, () => {
      if (this.connection.isClosed)
        return;
      this.markTop();
      this.selection.restore(selected, this.cursorRow() - end);
    });
    this.isAttached = true;
    this.isLoaded = true;
  }

  private async extendAsync(operation: () => Promise<void>, isComingBack: boolean = false): Promise<void> {
    this.isRebuilding = true;
    try {
      await operation();
    }
    catch (error) {
      this.isReturning = false;
      this.log(Resources.formatPagingFailed(error));
    }
    finally {
      this.isRebuilding = false;
      if (!Object.isNull(this.followed))
        this.window.follow(this.followed);
      this.followed = null;
    }
    if (this.isOutdated) {
      this.isOutdated = false;
      this.redraw();
      return;
    }
    if (this.isAttached) {
      this.isReturning = false;
      this.sendWaiting();
    }
    else if (!isComingBack && (this.isReturning || !Object.isNull(this.waiting)))
      void this.extendAsync(() => this.comeBackAsync(), true);
  }

  private async refreshAsync(drawPagesAsync: (attachment: TerminalAttachment, missed: string) => Promise<void>): Promise<void> {
    this.drawPagesAsync = drawPagesAsync;
    try {
      await this.connection.refreshAsync();
    }
    finally {
      this.drawPagesAsync = null;
    }
  }

  private async extendUpAsync(): Promise<void> {
    if (this.isAttached) {
      let isRedrawn: boolean = false;
      await this.refreshAsync(async (attachment, missed) => {
        await this.redrawAsync(attachment, missed);
        isRedrawn = true;
      });
      // Still at the top: there was no room for older lines above the live screen, so it is left behind. Without a page, another screen was drawn since.
      if (!isRedrawn || this.window.pages.length === 0 || this.terminal.buffer.active.type === Resources.alternateBuffer || this.terminal.buffer.active.viewportY > 0)
        return;
    }
    await this.prependAsync();
  }

  /** Draws the live screen anew below the lines the terminal had, and an older page above them, with the line that is being read where it was. */
  private async redrawAsync(attachment: TerminalAttachment, missed: string): Promise<void> {
    await this.catchUpAsync(missed);
    this.resize(attachment.size);
    this.window.follow(attachment.stored);
    if (this.top?.isDisposed === true || attachment.stored.end - this.window.last > this.terminal.buffer.normal.length + Resources.storedPageLines) {
      // Its first line isn't known any more, so the lines are counted from its end, down to the one at the top now: the person may scroll during each read.
      this.window.reset(attachment.stored);
      const screen: readonly LineText[] = await this.readScreenAsync(attachment);
      while (this.window.hasOlder && this.needsOlder(screen))
        await this.loadOlderAsync();
    }
    else {
      const count: number = this.window.pages.length;
      await this.loadNewerAsync(attachment.stored.end);
      if (this.window.hasOlder && count < this.pages)
        await this.loadOlderAsync();
    }
    await this.whileDraggedAsync();
    await this.rebuildAsync(attachment);
  }

  /** Writes what came before the attachment, so that the terminal ends where its screen does; nothing is pushed out meanwhile. */
  private async catchUpAsync(missed: string): Promise<void> {
    if (missed.length > 0)
      this.keepRows(this.terminal.buffer.normal.length + missed.length);
    await this.writeAsync(missed);
  }

  private async loadNewerAsync(end: number): Promise<void> {
    while (this.window.last < end) {
      const from: number = this.window.last;
      const page: TerminalLinePage = await this.fetchPageAsync(from, Math.min(from + Resources.storedPageLines, end));
      if (page.lines.length > 0)
        this.window.append(page);
      else
        this.window.follow(page.stored);
      if (this.window.last === from)
        return;
    }
  }

  private async loadOlderAsync(): Promise<void> {
    const page: TerminalLinePage = await this.fetchOlderAsync();
    if (page.lines.length > 0)
      this.window.prepend(page);
    else
      this.window.follow(page.stored);
  }

  private fetchOlderAsync(): Promise<TerminalLinePage> {
    return this.fetchPageAsync(Math.max(this.window.first - Resources.storedPageLines, this.window.stored.start), this.window.first);
  }

  /**
   * The rows the runtime's screen holds, which the terminal has too but the stored lines don't. The first one goes on from the stored lines when the
   * terminal holds more of its line.
   */
  private async readScreenAsync(attachment: TerminalAttachment): Promise<readonly LineText[]> {
    const rows: readonly LineText[] = await TerminalPager.readRowsAsync(attachment);
    await this.whileOpenAsync();
    const starts: readonly number[] = rows.flatMap((t, index) => t.isWrapped ? [] : [index]);
    const first: string = rows.slice(0, starts[1]).map(t => t.text).join(String.empty);
    const isSplit: boolean = TerminalPager.isEndOf(first, this.lastLines(starts.length).slice(starts.length - 1).join(String.empty));
    return rows.map(({ isWrapped, text }, index) => ({ text, isWrapped: isWrapped || isSplit && index === 0 }));
  }

  /** Reads an attachment's rows, down to the cursor's, in a terminal nobody sees, so they are the same as once they are drawn. */
  private static async readRowsAsync({ size, snapshot, pending }: TerminalAttachment): Promise<readonly LineText[]> {
    const unseen: Terminal = new Terminal({ cols: size.columns, rows: size.rows, scrollback: Resources.scrollback });
    try {
      await new Promise<void>(resolve => unseen.write(snapshot + pending, resolve));
      const rows: LineText[] = [];
      let isContinued: boolean = false;
      for (let row: number = unseen.buffer.normal.baseY + unseen.buffer.normal.cursorY, line: IBufferLine | undefined = unseen.buffer.normal.getLine(row); !Object.isUndefined(line);
        line = unseen.buffer.normal.getLine(--row)) {
        rows.push({ text: line.translateToString(!isContinued), isWrapped: line.isWrapped });
        isContinued = line.isWrapped;
      }
      return rows.reverse();
    }
    finally {
      unseen.dispose();
    }
  }

  /** Whether the pages don't reach the row that is read yet, or hold few rows above it while there is room for more. */
  private needsOlder(screen: readonly LineText[]): boolean {
    const above: number | null = this.rowsAbove(this.placeFromEnd(), screen);
    return Object.isNull(above) || above < Resources.storedPageLines / 2 && this.window.pages.length < this.pages;
  }

  /** How many rows the pages, and the screen below them, hold above a row, or null while they don't reach it. An empty row has to be there too. */
  private rowsAbove(place: LinePlace | null, screen: readonly LineText[]): number | null {
    let lines: number = place?.lines ?? 0;
    let length: number = place?.length ?? 0;
    let above: number | null = null;
    for (const { isWrapped, text } of [...this.window.pages.flatMap(t => t.lines), ...screen].reverse())
      if (!Object.isNull(above))
        above++;
      else if (lines > 0)
        lines -= isWrapped ? 0 : 1;
      else {
        length -= text.length;
        above = length > 0 ? null : 0;
      }
    return above;
  }

  /** Adds an older page and leaves the live screen behind, unless the person left the top meanwhile. */
  private async prependAsync(): Promise<void> {
    if (!this.window.hasOlder)
      return;
    const first: number = this.window.first;
    const page: TerminalLinePage = await this.fetchOlderAsync();
    if (await this.queueAsync(() => this.drawOlderAsync(page, first)))
      await this.extendDownAsync();
  }

  /** Draws an older page above the pages that started at `first`, and tells whether the person went to the bottom of the pages instead. */
  private async drawOlderAsync(page: TerminalLinePage, first: number): Promise<boolean> {
    await this.whileDraggedAsync();
    // What was printed before is drawn first, and what is printed from here on waits, so nothing of it can get between the pages.
    const paused: (() => void)[] = [];
    this.paused = paused;
    await this.writeAsync(String.empty);
    const { type, viewportY, baseY }: IBuffer = this.terminal.buffer.active;
    let isDrawn: boolean = false;
    let isAtBottom: boolean = false;
    // Without the page it was read for, another screen was drawn since.
    if (this.window.first === first)
      if (page.lines.length === 0)
        this.window.follow(page.stored);
      else if (viewportY > 0 && !this.isReturning)
        isAtBottom = !this.isAttached && viewportY >= baseY;
      else
        // The live screen stays when the person typed, or a full-screen program started, meanwhile.
        isDrawn = !this.isAttached || !this.isReturning && type !== Resources.alternateBuffer;
    this.isAttached = this.isAttached && !isDrawn;
    this.paused = null;
    // What waited is drawn, or only acknowledged when the live screen is left behind.
    for (const write of paused)
      write();
    if (isDrawn) {
      this.window.prepend(page);
      this.window.dropNewest();
      await this.rebuildAsync(null);
    }
    return isAtBottom;
  }

  /** Adds a newer page, or the live screen; one that isn't drawn, since the person left the bottom meanwhile or it can't be read, is let go again. */
  private async extendDownAsync(): Promise<void> {
    const shown: readonly TerminalLinePage[] = this.window.pages;
    let isDrawn: boolean = false;
    try {
      isDrawn = await this.appendAsync();
    }
    finally {
      if (!isDrawn && !this.isAttached)
        this.window.restore(shown);
    }
  }

  private async appendAsync(): Promise<boolean> {
    if (this.window.hasNewer)
      await this.loadNewerAsync(Math.min(this.window.last + Resources.storedPageLines, this.window.stored.end));
    await this.whileDraggedAsync();
    if (this.hasLeftBottom())
      return false;
    this.window.dropOldest();
    if (this.window.hasNewer)
      return this.queueAsync(async () => {
        // Another screen was drawn meanwhile.
        if (this.isAttached)
          return false;
        await this.rebuildAsync(null);
        return true;
      });
    let isDrawn: boolean = false;
    await this.refreshAsync(async attachment => {
      await this.whileDraggedAsync();
      if (this.hasLeftBottom()) {
        this.window.follow(attachment.stored);
        return;
      }
      const isWhole: boolean = attachment.stored.end === this.window.last;
      this.window.follow(attachment.stored);
      this.resize(attachment.size);
      await this.rebuildAsync(isWhole ? attachment : null);
      isDrawn = true;
    });
    return isDrawn;
  }

  private hasLeftBottom(): boolean {
    return !this.isReturning && this.terminal.buffer.active.viewportY < this.terminal.buffer.active.baseY;
  }

  private async comeBackAsync(): Promise<void> {
    try {
      await this.refreshAsync(async attachment => {
        this.window.reset(attachment.stored);
        await this.rebuildAsync(attachment);
      });
    }
    finally {
      if (!this.isAttached)
        this.sendWaiting();
    }
  }

  /** Draws the loaded pages, and the attachment's screen below them, with the line that was at the top there again. It resets the terminal at once, so what its caller checked still holds. */
  private async rebuildAsync(attachment: TerminalAttachment | null): Promise<void> {
    const place: StoredLinePlace | LinePlace | null = this.isAttached && !Object.isNull(attachment) ? this.placeFromEnd() : this.placeInPages();
    // The runtime's screen holds rows above the ones that show, so its first line can be that far up.
    const last: readonly string[] = place instanceof LinePlace && !Object.isNull(attachment)
      ? this.lastLines((attachment.snapshot + attachment.pending).split(Resources.lineFeed).length + this.terminal.rows) : [];
    const selected: SelectedRows | null = this.selection.read();
    const { viewportY }: IBuffer = this.terminal.buffer.active;
    if (Object.isNull(attachment)) {
      const modes: string = this.keyModes();
      this.terminal.reset();
      this.writeModes(modes);
    }
    else {
      this.onReset(attachment.size);
      this.restoreModes(attachment);
    }
    this.coloring?.clear();
    this.keepRows(this.pagedRows());
    this.forgetPages();
    if (this.window.first === this.window.stored.start && this.window.stored.dropped > 0)
      await this.writeAsync(`${Resources.noteAttributes}${Resources.formatDroppedLines(this.window.stored.dropped)}${Resources.resetAttributes}${Resources.lineBreak}`);
    const pages: readonly TerminalLinePage[] = this.window.pages;
    for (const [index, page] of pages.entries()) {
      this.drawnPages = [...this.drawnPages, new DrawnPage(page, this.terminal.registerMarker(0))];
      await this.writeAsync(TerminalLineEncoder.encode(page.lines, pages[index + 1]?.lines[0]?.isWrapped !== true));
    }
    const screen: IMarker = this.terminal.registerMarker(0);
    this.isAttached = !Object.isNull(attachment);
    if (!Object.isNull(attachment)) {
      await this.writeAsync(attachment.snapshot + attachment.pending);
      this.isLoaded = true;
    }
    this.markTop();
    const bottom: number = this.terminal.buffer.active.baseY;
    const isBack: boolean = this.isReturning && this.isAttached;
    const top: number = Object.isNull(place) ? bottom : place instanceof LinePlace ? this.rowFromEnd(place, screen.line, last) : this.rowInPages(place);
    this.terminal.scrollToLine(isBack ? bottom : Math.min(Math.max(0, top), bottom));
    this.selection.restore(selected, top - viewportY);
    this.markSeam(screen, this.window.last);
    this.isReturning = this.isReturning && !this.isAttached;
  }

  /**
   * The row at the top, counted from the cursor's line, or null at the bottom. Where the last drawing broke a line in two, at the first row of the
   * runtime's screen, the stored lines hold it in one piece now, so it counts as one.
   */
  private placeFromEnd(): LinePlace | null {
    const { viewportY, baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    if (viewportY >= baseY)
      return null;
    const seam: number = (this.isSeamJoined() ? this.seam ?? this.top : null)?.line ?? -1;
    const next: number = this.lineAfter(viewportY);
    let lines: number = viewportY < seam ? -1 : 0;
    for (let row: number = next; row <= baseY + cursorY; row++)
      lines += this.isContinued(row) ? 0 : 1;
    let start: number = viewportY;
    while (this.isContinued(start))
      start--;
    const isJoined: boolean = next === seam;
    const end: number = isJoined ? this.lineAfter(next) : next;
    let length: number = 0;
    for (let row: number = viewportY, line: IBufferLine | undefined = this.lineAt(row); row < end && !Object.isUndefined(line); line = this.lineAt(++row))
      length += line.translateToString(!this.isContinued(row + 1)).length;
    return new LinePlace(lines, end - 1 - viewportY, start < 0 || start === seam || !this.isLineStart(start, false) ? null : viewportY - start, isJoined, length);
  }

  private isSeamJoined(): boolean {
    const page: TerminalLinePage | undefined = this.window.pages.find(t => t.start <= this.seamLine && this.seamLine < t.start + t.lines.length);
    return page?.lines[this.seamLine - page.start]?.isWrapped === true;
  }

  private markSeam(seam: IMarker | null, line: number): void {
    this.seam?.dispose();
    this.seam = seam;
    this.seamLine = line;
  }

  private lineAt(row: number): IBufferLine | undefined {
    return this.terminal.buffer.normal.getLine(row);
  }

  private isContinued(row: number): boolean {
    return this.lineAt(row)?.isWrapped === true;
  }

  private lineAfter(row: number): number {
    let next: number = row + 1;
    while (this.isContinued(next))
      next++;
    return next;
  }

  /** The row at the top, counted from the start of the stored line it belongs to, or null when no page is drawn. */
  private placeInPages(): StoredLinePlace | null {
    const top: number = this.terminal.buffer.active.viewportY;
    let place: StoredLinePlace | null = null;
    // The note about dropped lines, above the first page, counts as that page's.
    for (const drawn of this.drawnPages)
      if (Object.isNull(place) || drawn.marker.line <= top)
        place = this.placeInPage(drawn, top);
    return place;
  }

  private placeInPage({ page, marker }: DrawnPage, top: number): StoredLinePlace {
    let line: number = page.start;
    let row: number = marker.line;
    for (const [index, { isWrapped }] of page.lines.entries()) {
      if (index === 0 || isWrapped)
        continue;
      const next: number = this.lineAfter(row);
      if (next > top)
        break;
      line = page.start + index;
      row = next;
    }
    return new StoredLinePlace(line, top - row);
  }

  /** The top when the line isn't stored any more, and the bottom when no page is drawn. */
  private rowInPages(place: StoredLinePlace): number {
    const drawn: DrawnPage | undefined = this.drawnPages.find(({ page }) => page.start <= place.line && place.line < page.start + page.lines.length);
    if (Object.isUndefined(drawn))
      return this.drawnPages.length > 0 ? 0 : this.terminal.buffer.active.baseY;
    let row: number = drawn.marker.line;
    for (const { isWrapped } of drawn.page.lines.slice(1, place.line - drawn.page.start + 1))
      if (!isWrapped)
        row = this.lineAfter(row);
    return row + place.rows;
  }

  /**
   * `screen` is the live screen's first row, and `last` what the last lines showed before: a line that goes on into the screen from the stored ones is
   * two lines here, where it was one.
   */
  private rowFromEnd(place: LinePlace, screen: number, last: readonly string[]): number {
    const { baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    let below: number = 0;
    for (let row: number = screen + 1; row <= baseY + cursorY; row++)
      below += this.isContinued(row) ? 0 : 1;
    const before: string = last.slice(below, below + 1).join(String.empty);
    const now: string = this.lastLines(below + 1).slice(below).join(String.empty);
    const isSplit: boolean = TerminalPager.isEndOf(now, before);
    // A line that is split here, or was, may take one row more than it did, so its rows count from its start where that is known, and drawn too.
    if (!Object.isNull(place.offset) && (place.isJoined || isSplit && place.lines === below)) {
      const start: number = this.rowAbove(place.lines + (isSplit && place.lines >= below ? 2 : 1)) + 1;
      if (this.isLineStart(start, isSplit))
        return start + place.offset;
    }
    return this.rowAbove(place.lines + (isSplit && place.lines > below ? 1 : 0)) - place.rows;
  }

  /** Whether the line that is drawn from this row on starts there. Only the oldest one can lack its start: that of the oldest page, or without a page the screen's. */
  private isLineStart(row: number, isScreenSplit: boolean): boolean {
    const oldest: DrawnPage | undefined = this.drawnPages[0];
    return row > (oldest?.marker.line ?? 0) || !(oldest?.page.lines[0]?.isWrapped ?? isScreenSplit);
  }

  /** What so many lines show, from the cursor's upwards. */
  private lastLines(count: number): readonly string[] {
    const { baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    const lines: string[] = [];
    let text: string = String.empty;
    for (let row: number = baseY + cursorY, line: IBufferLine | undefined = this.lineAt(row); lines.length < count && !Object.isUndefined(line); line = this.lineAt(--row)) {
      // Only the last row of a line loses the blanks at its end.
      text = line.translateToString(!this.isContinued(row + 1)) + text;
      if (this.isContinued(row))
        continue;
      lines.push(text);
      text = String.empty;
    }
    return lines;
  }

  /** Whether a line is only the end of the one it was before. */
  private static isEndOf(now: string, before: string): boolean {
    return before.length > now.length && before.endsWith(now);
  }

  /** The row right above so many lines, the cursor's being the last of them. */
  private rowAbove(lines: number): number {
    const { baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    let row: number = baseY + cursorY;
    for (let left: number = lines; left > 0 && row >= 0; row--)
      left -= this.isContinued(row) ? 0 : 1;
    return row;
  }

  private forgetPages(): void {
    for (const { marker } of this.drawnPages)
      marker.dispose();
    this.drawnPages = [];
  }

  /** Gives the terminal the attachment's size before its place is read, since its lines wrap differently there. */
  private resize(size: TerminalSize): void {
    if (this.terminal.cols === size.columns && this.terminal.rows === size.rows)
      return;
    const { viewportY, baseY }: IBuffer = this.terminal.buffer.active;
    const read: IMarker | undefined = viewportY < baseY ? this.terminal.registerMarker(viewportY - this.cursorRow()) : undefined;
    this.selection.resize(size.columns, size.rows);
    this.terminal.scrollToLine(read?.line ?? this.terminal.buffer.active.baseY);
    read?.dispose();
  }

  private markTop(): void {
    this.top?.dispose();
    this.top = this.terminal.buffer.active.type === Resources.alternateBuffer ? undefined : this.terminal.registerMarker(-this.cursorRow());
  }

  private restoreModes(attachment: TerminalAttachment): void {
    const tail: string = attachment.snapshot.slice(attachment.snapshot.search(Resources.modesTail));
    this.writeModes((tail.match(Resources.inputModes) ?? []).join(String.empty));
  }

  private sendWaiting(): void {
    const waiting: readonly (() => void)[] = this.waiting ?? [];
    this.waiting = null;
    for (const send of waiting)
      this.sendOrHold(send);
  }

  private sendOrHold(send: () => void): void {
    if (Object.isNull(this.held))
      send();
    else
      this.held.push(send);
  }

  private keyModes(): string {
    const modes: IModes = this.terminal.modes;
    return (modes.applicationCursorKeysMode ? Resources.applicationCursorKeysOn : String.empty) + (modes.applicationKeypadMode ? Resources.applicationKeypadOn : String.empty) +
      (modes.bracketedPasteMode ? Resources.bracketedPasteOn : String.empty);
  }

  private writeModes(modes: string): void {
    const held: (() => void)[] = this.held ?? [];
    this.held = held;
    this.terminal.write(modes, () => {
      this.held = null;
      for (const send of held)
        send();
    });
  }

  private pagedRows(): number {
    const columns: number = this.terminal.cols;
    let rows: number = 0;
    for (const page of this.window.pages)
      for (const line of page.lines)
        rows += Math.max(1, Math.ceil(TerminalPager.cells(line.text) / columns));
    return rows;
  }

  private static cells(text: string): number {
    let cells: number = 0;
    for (const character of text)
      cells += character.length > 1 || character.charCodeAt(0) >= Resources.wideCharacterStart ? Resources.wideCharacterCells : 1;
    return cells;
  }

  private keepRows(paged: number): void {
    const scrollback: number = Resources.scrollback + paged;
    if (this.terminal.options.scrollback !== scrollback)
      this.terminal.options.scrollback = scrollback;
  }

  private cursorRow(): number {
    const buffer: IBuffer = this.terminal.buffer.active;
    return buffer.baseY + buffer.cursorY;
  }

  private writeAsync(data: string): Promise<void> {
    return new Promise<void>(resolve => this.terminal.write(data, () => {
      if (!this.connection.isClosed)
        resolve();
    }));
  }

  /** Goes on once the person's drag ended, which drawing the terminal anew would end. */
  private async whileDraggedAsync(): Promise<void> {
    if (!this.selection.isDragged)
      return;
    await this.selection.whileDraggedAsync();
    await this.whileOpenAsync();
  }

  /** Goes on only while the connection is open: once it closed, the terminal belongs to another one, so what waits here ends. */
  private whileOpenAsync(): Promise<void> {
    return new Promise<void>(resolve => {
      if (!this.connection.isClosed)
        resolve();
    });
  }

  private async fetchPageAsync(start: number, end: number): Promise<TerminalLinePage> {
    const page: TerminalLinePage = await this.connection.readLinesAsync(start, end - start);
    await this.whileOpenAsync();
    return new TerminalLinePage(page.start, page.lines.slice(0, Math.max(0, end - page.start)), page.stored);
  }
}
