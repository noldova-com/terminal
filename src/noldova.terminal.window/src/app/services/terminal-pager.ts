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
import { LinePlace } from "../models/line-place.ts";
import { PagePlace } from "../models/page-place.ts";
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
  private readonly pageRows: Map<number, IMarker> = new Map<number, IMarker>();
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
    if (viewportY === 0 && (this.window.hasOlder || this.isAttached && this.top?.isDisposed === true))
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
    this.forgetPageRows();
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
    const { baseY, length, viewportY }: IBuffer = this.terminal.buffer.normal;
    if (this.top?.isDisposed === true || attachment.stored.end - this.window.last > length + Resources.storedPageLines) {
      // Its first line isn't known any more, so the lines are counted from its end; at least the screen below them comes with the attachment.
      const rows: number = baseY - viewportY + Resources.storedPageLines / 2;
      this.window.reset(attachment.stored);
      while (this.window.hasOlder && this.joinedRows() < rows)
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
    if (page.lines.length === 0) {
      this.window.follow(page.stored);
      return;
    }
    const { viewportY, baseY }: IBuffer = this.terminal.buffer.active;
    if (this.isReturning && this.isAttached)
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

  private async extendDownAsync(): Promise<void> {
    if (this.window.hasNewer)
      await this.loadNewerAsync(Math.min(this.window.last + Resources.storedPageLines, this.window.stored.end));
    if (this.hasLeftBottom())
      return;
    this.window.dropOldest();
    if (this.window.hasNewer) {
      await this.rebuildAsync(null);
      return;
    }
    await this.refreshAsync(async attachment => {
      if (this.hasLeftBottom()) {
        this.window.follow(attachment.stored);
        return;
      }
      const isWhole: boolean = attachment.stored.end === this.window.last;
      this.window.follow(attachment.stored);
      this.resize(attachment.size);
      await this.rebuildAsync(isWhole ? attachment : null);
    });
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

  /** Draws the loaded pages, and the attachment's screen below them, with the line that was at the top there again. */
  private async rebuildAsync(attachment: TerminalAttachment | null): Promise<void> {
    await this.writeAsync(String.empty);
    const place: PagePlace | LinePlace | null = this.isAttached && !Object.isNull(attachment) ? this.placeFromEnd() : this.placeInPage();
    const read: string = this.textAt(this.terminal.buffer.normal.viewportY);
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
    this.forgetPageRows();
    if (this.window.first === this.window.stored.start && this.window.stored.dropped > 0)
      await this.writeAsync(`${Resources.noteAttributes}${Resources.formatDroppedLines(this.window.stored.dropped)}${Resources.resetAttributes}${Resources.lineBreak}`);
    const pages: readonly TerminalLinePage[] = this.window.pages;
    for (const [index, page] of pages.entries()) {
      this.pageRows.set(page.start, this.terminal.registerMarker(0));
      await this.writeAsync(TerminalLineEncoder.encode(page.lines, pages[index + 1]?.lines[0]?.isWrapped !== true));
    }
    this.isAttached = !Object.isNull(attachment);
    if (!Object.isNull(attachment)) {
      await this.writeAsync(attachment.snapshot + attachment.pending);
      this.isLoaded = true;
    }
    this.markTop();
    const bottom: number = this.terminal.buffer.active.baseY;
    const isBack: boolean = this.isReturning && this.isAttached;
    this.terminal.scrollToLine(Object.isNull(place) || isBack ? bottom : Math.min(Math.max(0, this.rowOf(place, read)), bottom));
    this.isReturning = this.isReturning && !this.isAttached;
  }

  /** The row at the top, counted from the cursor's line, or null at the bottom. */
  private placeFromEnd(): LinePlace | null {
    const { viewportY, baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    if (viewportY >= baseY)
      return null;
    let next: number = viewportY + 1;
    while (this.isContinued(next))
      next++;
    let lines: number = 0;
    for (let row: number = next; row <= baseY + cursorY; row++)
      lines += this.isContinued(row) ? 0 : 1;
    return new LinePlace(lines, next - 1 - viewportY);
  }

  private isContinued(row: number): boolean {
    return this.terminal.buffer.normal.getLine(row)?.isWrapped === true;
  }

  /** The row at the top, counted from the start of a page that stays, or null when none does. */
  private placeInPage(): PagePlace | null {
    const top: number = this.terminal.buffer.active.viewportY;
    let place: PagePlace | null = null;
    for (const { start } of this.window.pages) {
      const marker: IMarker | undefined = this.pageRows.get(start);
      if (!Object.isUndefined(marker) && !marker.isDisposed && (Object.isNull(place) || marker.line <= top))
        place = new PagePlace(start, top - marker.line);
    }
    return place;
  }

  private rowOf(place: PagePlace | LinePlace, read: string): number {
    if (place instanceof PagePlace)
      return place.offset + Math.max(0, ...[...this.pageRows].filter(([page]) => page === place.page).map(([, marker]) => marker.line));
    const row: number = this.rowAbove(place.lines) - place.rows;
    // A line that goes on from the stored lines into the screen is two lines here, where it was one.
    const above: number = this.rowAbove(place.lines + 1) - place.rows;
    return this.textAt(row) !== read && this.textAt(above) === read ? above : row;
  }

  /** The row right above so many lines, the cursor's being the last of them. */
  private rowAbove(lines: number): number {
    const { baseY, cursorY }: IBuffer = this.terminal.buffer.normal;
    let row: number = baseY + cursorY;
    for (let left: number = lines; left > 0 && row >= 0; row--)
      left -= this.isContinued(row) ? 0 : 1;
    return row;
  }

  private textAt(row: number): string {
    return this.terminal.buffer.normal.getLine(row)?.translateToString(true) ?? String.empty;
  }

  private forgetPageRows(): void {
    for (const marker of this.pageRows.values())
      marker.dispose();
    this.pageRows.clear();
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

  /** How many rows the pages take at least, with the lines they were wrapped from joined, as they are drawn. */
  private joinedRows(): number {
    let rows: number = 0;
    let cells: number = 0;
    for (const page of this.window.pages)
      for (const line of page.lines) {
        const before: number = line.isWrapped ? cells : 0;
        cells = before + TerminalPager.cells(line.text);
        rows += Math.max(1, Math.ceil(cells / this.terminal.cols)) - (line.isWrapped ? Math.ceil(before / this.terminal.cols) : 0);
      }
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

  private async fetchPageAsync(start: number, end: number): Promise<TerminalLinePage> {
    const page: TerminalLinePage = await this.connection.readLinesAsync(start, end - start);
    return new TerminalLinePage(page.start, page.lines.slice(0, Math.max(0, end - page.start)), page.stored);
  }
}
