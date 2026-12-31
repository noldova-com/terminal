/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalLinePage, TerminalLineRange, type TerminalAttachment, type TerminalSize } from "@noldova/terminal.protocol";
import type { IBuffer, IMarker, IModes, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import { DrawnPage } from "../models/drawn-page.ts";
import { LinePlace } from "../models/line-place.ts";
import { StoredLinePlace } from "../models/stored-line-place.ts";
import { StoredLinesWindow } from "../models/stored-lines-window.ts";
import type { CommandColoring } from "./command-coloring.ts";
import type { TerminalConnection } from "./terminal-connection.ts";
import { TerminalLineEncoder } from "./terminal-line-encoder.ts";

export class TerminalPager {
  private readonly terminal: Terminal;
  private readonly onReset: (size: TerminalSize) => void;
  private readonly log: (message: string) => void;
  private readonly pages: number;
  private readonly coloring: CommandColoring | null;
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
  /** The normal screen's first row; it's gone once the terminal had more lines than it keeps, and undefined while only the alternate screen was drawn. */
  private top: IMarker | undefined = undefined;

  public readonly connection: TerminalConnection;

  public constructor(terminal: Terminal, connection: TerminalConnection, onReset: (size: TerminalSize) => void,
    log: (message: string) => void, pages: number, coloring: CommandColoring | null = null) {
    this.terminal = terminal;
    this.connection = connection;
    this.onReset = onReset;
    this.log = log;
    this.pages = pages;
    this.coloring = coloring;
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
    const drawing: Promise<void> = this.drawing.then(() => this.drawNowAsync(drawPagesAsync, attachment, isRecovering, missed));
    this.drawing = drawing.catch(() => undefined);
    return drawing;
  }

  public write(data: string, written: () => void): void {
    if (this.isAttached)
      this.terminal.write(data, written);
    else
      written();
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
    if (!Object.isNull(this.waiting)) {
      this.waiting.push(() => this.type(data));
      return;
    }
    if (!Object.isNull(this.held) && this.held.length > 0) {
      this.held.push(() => this.type(data));
      return;
    }
    this.connection.input(data);
    if (Resources.terminalReport.test(data))
      return;
    // Typing goes to the bottom, also while the terminal is drawn anew.
    this.isReturning = !this.isAttached || this.isRebuilding;
    if (!this.isAttached && !this.isRebuilding)
      void this.extendAsync(() => this.comeBackAsync(), true);
  }

  public paste(text: string): void {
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
    // Lines it shows may have been dropped since, which the note at the top then says.
    if (viewportY === 0 && (this.window.hasOlder || this.isAttached && this.top?.isDisposed === true || this.drawnPages.some(t => t.page.start < this.window.first)))
      void this.extendAsync(() => this.extendUpAsync());
    else if (!this.isAttached && viewportY >= this.terminal.buffer.active.baseY)
      void this.extendAsync(() => this.extendDownAsync());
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
    this.window.reset(attachment.stored);
    this.onReset(attachment.size);
    this.coloring?.clear();
    this.restoreModes(attachment);
    this.keepRows(0);
    this.forgetPages();
    this.terminal.write(attachment.snapshot + attachment.pending, () => {
      if (!this.connection.isClosed)
        this.markTop();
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
      while (this.window.hasOlder && this.loadedLines() < (this.placeFromEnd()?.lines ?? 0) + Resources.storedPageLines / 2)
        await this.loadOlderAsync();
    }
    else {
      const count: number = this.window.pages.length;
      await this.loadNewerAsync(attachment.stored.end);
      if (this.window.hasOlder && count < this.pages)
        await this.loadOlderAsync();
    }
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

  /** Adds an older page and leaves the live screen behind, unless the person left the top meanwhile. */
  private async prependAsync(): Promise<void> {
    if (!this.window.hasOlder)
      return;
    const page: TerminalLinePage = await this.fetchOlderAsync();
    await this.writeAsync(String.empty);
    if (page.lines.length === 0) {
      this.window.follow(page.stored);
      return;
    }
    const { type, viewportY, baseY }: IBuffer = this.terminal.buffer.active;
    // The live screen stays when the person typed, or a full-screen program started, meanwhile.
    if (this.isAttached && (this.isReturning || type === Resources.alternateBuffer))
      return;
    if (viewportY > 0 && !this.isReturning) {
      if (!this.isAttached && viewportY >= baseY)
        await this.extendDownAsync();
      return;
    }
    this.window.prepend(page);
    this.window.dropNewest();
    await this.rebuildAsync(null);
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
    if (this.hasLeftBottom())
      return false;
    this.window.dropOldest();
    if (this.window.hasNewer) {
      await this.rebuildAsync(null);
      return true;
    }
    let isDrawn: boolean = false;
    await this.refreshAsync(async attachment => {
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
    this.terminal.scrollToLine(Object.isNull(place) || isBack ? bottom : Math.min(Math.max(0, this.rowOf(place, screen.line)), bottom));
    screen.dispose();
    this.isReturning = this.isReturning && !this.isAttached;
  }

  /** The row at the top, counted from the cursor's line, or null at the bottom. */
  private placeFromEnd(): LinePlace | null {
    const { viewportY, baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    if (viewportY >= baseY)
      return null;
    const next: number = this.lineAfter(viewportY);
    let lines: number = 0;
    for (let row: number = next; row <= baseY + cursorY; row++)
      lines += this.isContinued(row) ? 0 : 1;
    let start: number = viewportY;
    while (this.isContinued(start))
      start--;
    return new LinePlace(lines, next - 1 - viewportY, viewportY - start, this.lastLines());
  }

  private isContinued(row: number): boolean {
    return this.terminal.buffer.normal.getLine(row)?.isWrapped === true;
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
    const pages: readonly DrawnPage[] = this.drawnPages.filter(t => !t.marker.isDisposed);
    const drawn: DrawnPage | undefined = pages.findLast(t => t.marker.line <= top) ?? pages[0];
    if (Object.isUndefined(drawn))
      return null;
    const { page, marker }: DrawnPage = drawn;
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

  private rowOf(place: StoredLinePlace | LinePlace, screen: number): number {
    return place instanceof LinePlace ? this.rowFromEnd(place, screen) : this.rowInPages(place);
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

  /** `screen` is the live screen's first row: a line that goes on into it from the stored ones is two lines here, where it was one. */
  private rowFromEnd(place: LinePlace, screen: number): number {
    const { baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    let below: number = 0;
    for (let row: number = screen + 1; row <= baseY + cursorY; row++)
      below += this.isContinued(row) ? 0 : 1;
    const before: string = place.last.slice(below, below + 1).join(String.empty);
    const now: string = this.lastLines().slice(below, below + 1).join(String.empty);
    const isSplit: boolean = before.length > now.length && before.endsWith(now);
    // The split line itself may take one row more than it did, so its rows count from its start.
    if (isSplit && place.lines === below)
      return this.rowAbove(below + 2) + 1 + place.offset;
    return this.rowAbove(place.lines + (isSplit && place.lines > below ? 1 : 0)) - place.rows;
  }

  /** What the lines from the cursor's upwards show, as many as a screen can hold. */
  private lastLines(): readonly string[] {
    const { baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    const lines: string[] = [];
    let text: string = String.empty;
    for (let row: number = baseY + cursorY; row >= 0 && lines.length < this.terminal.rows; row--) {
      text = (this.terminal.buffer.normal.getLine(row)?.translateToString(!this.isContinued(row + 1)) ?? String.empty) + text;
      if (this.isContinued(row))
        continue;
      lines.push(text);
      text = String.empty;
    }
    return lines;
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
    this.terminal.resize(size.columns, size.rows);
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

  /** How many lines the pages hold, whatever rows they take. */
  private loadedLines(): number {
    return this.window.pages.reduce((count, page) => count + page.lines.filter(t => !t.isWrapped).length, 0);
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

  private async fetchPageAsync(start: number, end: number): Promise<TerminalLinePage> {
    const page: TerminalLinePage = await this.connection.readLinesAsync(start, end - start);
    return new TerminalLinePage(page.start, page.lines.slice(0, Math.max(0, end - page.start)), page.stored);
  }
}
