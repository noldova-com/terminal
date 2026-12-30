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
import type { EnteredInput } from "../models/entered-input.ts";
import { StoredLinesWindow } from "../models/stored-lines-window.ts";
import type { CommandColoring } from "./command-coloring.ts";
import { CommandPlaces } from "./command-places.ts";
import type { TerminalConnection } from "./terminal-connection.ts";
import { TerminalLineEncoder } from "./terminal-line-encoder.ts";

export class TerminalPager {
  private readonly terminal: Terminal;
  private readonly onReset: (size: TerminalSize) => void;
  private readonly log: (message: string) => void;
  private readonly pages: number;
  private readonly coloring: CommandColoring | null;
  private readonly window: StoredLinesWindow;
  private drawPagesAsync: ((attachment: TerminalAttachment) => Promise<void>) | null = null;
  private drawing: Promise<void> = Promise.resolve();
  private followed: TerminalLineRange | null = null;
  private held: (() => void)[] | null = [];
  private waiting: (() => void)[] | null = null;
  private isLoaded: boolean = false;
  private isAttached: boolean = true;
  private isRebuilding: boolean = false;
  private isReturning: boolean = false;
  private isOutdated: boolean = false;
  /** The first row; it's gone once the terminal had more lines than it keeps. */
  private top: IMarker | undefined = undefined;
  private pasting: ((data: string) => void) | null = null;

  public readonly connection: TerminalConnection;
  public readonly places: CommandPlaces;

  public constructor(terminal: Terminal, connection: TerminalConnection, onReset: (size: TerminalSize) => void,
    log: (message: string) => void, pages: number, coloring: CommandColoring | null = null) {
    this.terminal = terminal;
    this.connection = connection;
    this.places = new CommandPlaces(terminal, coloring);
    this.onReset = onReset;
    this.log = log;
    this.pages = pages;
    this.coloring = coloring;
    this.window = new StoredLinesWindow(pages, new TerminalLineRange(0, 0));
  }

  public drawAsync(attachment: TerminalAttachment, isRecovering: boolean): Promise<void> {
    const drawPagesAsync: ((attachment: TerminalAttachment) => Promise<void>) | null = this.drawPagesAsync;
    this.drawPagesAsync = null;
    const drawing: Promise<void> = this.drawing.then(() => this.drawNowAsync(drawPagesAsync, attachment, isRecovering));
    this.drawing = drawing.catch(() => undefined);
    return drawing;
  }

  public write(data: string, written: () => void): void {
    if (this.isAttached)
      this.terminal.write(data, written);
    else
      written();
  }

  /** Whether the pane has its lines, so that one of them can be brought into view. */
  public get isReady(): boolean {
    return this.isLoaded && !this.isRebuilding;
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

  public typeSharedAsync(data: string, receivers: number): Promise<EnteredInput> {
    return new Promise<EnteredInput>(resolve => this.type(data, t => resolve(this.connection.inputSharedAsync(t, receivers))));
  }

  public pasteSharedAsync(text: string, receivers: number): Promise<EnteredInput> {
    return new Promise<EnteredInput>(resolve => this.paste(text, t => resolve(this.connection.inputSharedAsync(t, receivers))));
  }

  /** Takes what the terminal makes of a paste, which isn't typed. */
  public takePasted(data: string): boolean {
    this.pasting?.(data);
    return !Object.isNull(this.pasting);
  }

  public type(data: string, send: (data: string) => void = t => this.connection.input(t)): void {
    if (!Object.isNull(this.waiting)) {
      this.waiting.push(() => this.type(data, send));
      return;
    }
    if (!Object.isNull(this.held) && this.held.length > 0) {
      this.held.push(() => this.type(data, send));
      return;
    }
    send(data);
    if (this.isAttached)
      return;

    this.isReturning = true;
    if (!this.isRebuilding)
      void this.extendAsync(() => this.comeBackAsync());
  }

  public paste(text: string, send: (data: string) => void = t => this.connection.input(t)): void {
    if (!Object.isNull(this.waiting))
      this.waiting.push(() => this.pasteNow(text, send));
    else if (!this.isAttached) {
      this.waiting = [() => this.pasteNow(text, send)];
      this.isReturning = true;
      if (!this.isRebuilding)
        void this.extendAsync(() => this.comeBackAsync());
    }
    else
      this.sendOrHold(() => this.pasteNow(text, send));
  }

  private pasteNow(text: string, send: (data: string) => void): void {
    this.pasting = send;
    try {
      this.terminal.paste(text);
    }
    finally {
      this.pasting = null;
    }
  }

  public scroll(viewportY: number): void {
    if (!this.isLoaded || this.isRebuilding)
      return;
    if (viewportY === 0 && (this.window.hasOlder || this.isAttached && this.top?.isDisposed === true))
      void this.extendAsync(() => this.extendUpAsync());
    else if (!this.isAttached && viewportY >= this.terminal.buffer.active.baseY)
      void this.extendAsync(() => this.extendDownAsync());
  }

  /** The number of the first stored line the terminal has, or of the line after its last one. */
  public edgeLine(isUp: boolean): number {
    return isUp ? this.window.first : this.window.last;
  }

  /** Shows a stored line with the lines around it, and leaves out what lies between them and the ones it had. A newer line brings back the live end. */
  public async showAsync(line: number): Promise<void> {
    if (!this.isLoaded || this.isRebuilding)
      return;
    if (line >= this.window.stored.end) {
      if (!this.isAttached)
        await this.extendAsync(() => this.comeBackAsync());
      return;
    }
    await this.extendAsync(async () => {
      const start: number = Math.max(this.window.stored.start, line - Resources.storedPageLines / 2);
      const page: TerminalLinePage = await this.fetchPageAsync(start, Math.min(start + Resources.storedPageLines, this.window.stored.end));
      this.window.show(page);
      await this.rebuildAsync(null, page.start, Math.max(0, line - page.start - 1));
    });
  }

  /** Draws the terminal anew after its lines were cleared, so that none of them comes back from a page. */
  public redraw(): void {
    if (this.isRebuilding)
      this.isOutdated = true;
    else if (this.isLoaded)
      void this.extendAsync(() => this.comeBackAsync());
  }

  public close(): void {
    this.connection.close();
    this.places.dispose();
  }

  private async drawNowAsync(drawPagesAsync: ((attachment: TerminalAttachment) => Promise<void>) | null, attachment: TerminalAttachment,
    isRecovering: boolean): Promise<void> {
    if (isRecovering && this.window.pages.length > 0 && this.terminal.buffer.active.viewportY < this.terminal.buffer.active.baseY) {
      this.window.follow(attachment.stored);
      this.isAttached = false;
      return;
    }
    if (!Object.isNull(drawPagesAsync)) {
      try {
        await drawPagesAsync(attachment);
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
    this.places.clear();
    this.terminal.write(attachment.snapshot + attachment.pending, () => {
      this.addPlaces(attachment);
      this.places.finishAdding();
      if (!this.connection.isClosed)
        this.markTop();
    });
    this.isAttached = true;
    this.isLoaded = true;
  }

  private async extendAsync(operation: () => Promise<void>): Promise<void> {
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
    if (Object.isNull(this.waiting))
      return;
    if (this.isAttached)
      this.sendWaiting();
    else
      void this.extendAsync(() => this.comeBackAsync());
  }

  private async refreshAsync(drawPagesAsync: (attachment: TerminalAttachment) => Promise<void>): Promise<void> {
    this.drawPagesAsync = drawPagesAsync;
    try {
      await this.connection.refreshAsync();
    }
    finally {
      this.drawPagesAsync = null;
    }
  }

  private async extendUpAsync(): Promise<void> {
    const anchor: number = this.window.first;
    if (this.isAttached)
      await this.refreshAsync(async attachment => {
        const above: number = this.terminal.buffer.active.baseY;
        await this.catchUpAsync(attachment.stored.end, above);
        await this.prependAsync(attachment, anchor);
        // The same line stays at the top, also when it isn't the one the pages were added before.
        if (this.isAttached && !this.isReturning)
          this.terminal.scrollToLine(Math.max(0, this.terminal.buffer.active.baseY - above));
      });
    else
      await this.prependAsync(null, anchor);
  }

  private async prependAsync(attachment: TerminalAttachment | null, anchor: number): Promise<void> {
    if (this.window.hasOlder) {
      const page: TerminalLinePage = await this.fetchPageAsync(Math.max(this.window.first - Resources.storedPageLines, this.window.stored.start), this.window.first);
      if (page.lines.length > 0) {
        const isDetached: boolean = this.window.prepend(page);
        await this.rebuildAsync(isDetached ? null : attachment, anchor, 0);
        return;
      }
      this.window.follow(page.stored);
    }
    if (!Object.isNull(attachment))
      await this.rebuildAsync(attachment, anchor, 0);
  }

  private async extendDownAsync(): Promise<void> {
    let anchor: number = this.window.last;
    if (this.window.hasNewer) {
      const page: TerminalLinePage = await this.fetchPageAsync(this.window.last, Math.min(this.window.last + Resources.storedPageLines, this.window.stored.end));
      if (page.lines.length > 0) {
        anchor = page.start;
        this.window.append(page);
      }
      else
        this.window.follow(page.stored);
    }
    if (this.window.hasNewer) {
      await this.rebuildAsync(null, anchor, -this.terminal.rows);
      return;
    }
    await this.refreshAsync(async attachment => {
      if (attachment.stored.end === this.window.last)
        await this.rebuildAsync(attachment, anchor, -this.terminal.rows);
      else {
        this.window.follow(attachment.stored);
        await this.rebuildAsync(null, anchor, -this.terminal.rows);
      }
    });
  }

  private async comeBackAsync(): Promise<void> {
    try {
      await this.refreshAsync(async attachment => {
        this.window.reset(attachment.stored);
        await this.rebuildAsync(attachment, attachment.stored.end, Number.MAX_SAFE_INTEGER);
      });
    }
    finally {
      if (!this.isAttached)
        this.sendWaiting();
    }
  }

  /** Loads what was stored since the terminal was drawn, or of much more than it has, as many lines as it has `above` its screen. */
  private async catchUpAsync(end: number, above: number): Promise<void> {
    if (end - this.window.last > Math.min(above + Resources.storedPageLines, this.pages * Resources.storedPageLines))
      this.window.startAt(end - (above <= Resources.storedPageLines ? 0 : Math.min(above, this.pages * Resources.storedPageLines)), new TerminalLineRange(this.window.stored.start, end, this.window.stored.dropped));
    while (this.window.last < end) {
      const page: TerminalLinePage = await this.fetchPageAsync(this.window.last, Math.min(this.window.last + Resources.storedPageLines, end));
      if (page.lines.length === 0)
        break;
      this.window.append(page);
    }
  }

  private async rebuildAsync(attachment: TerminalAttachment | null, anchor: number, offset: number): Promise<void> {
    await this.writeAsync(String.empty);
    if (Object.isNull(attachment)) {
      const modes: string = this.keyModes();
      this.terminal.reset();
      this.writeModes(modes);
    }
    else {
      this.onReset(attachment.size);
      this.restoreModes(attachment);
    }
    this.places.clear();
    this.keepRows(this.pagedRows());
    if (this.window.first === this.window.stored.start && this.window.stored.dropped > 0)
      await this.writeAsync(`${Resources.noteAttributes}${Resources.formatDroppedLines(this.window.stored.dropped)}${Resources.resetAttributes}${Resources.lineBreak}`);
    const pages: readonly TerminalLinePage[] = this.window.pages;
    let anchorRow: number = 0;
    for (const [index, page] of pages.entries()) {
      if (page.start === anchor)
        anchorRow = this.cursorRow();
      let from: number = 0;
      for (const place of page.places.filter(t => t.row < page.lines.length)) {
        if (place.row > from)
          await this.writeAsync(TerminalLineEncoder.encode(page.lines.slice(from, place.row), page.lines[place.row]?.isWrapped !== true));
        from = place.row;
        this.places.add(place, 0);
      }
      await this.writeAsync(TerminalLineEncoder.encode(page.lines.slice(from), pages[index + 1]?.lines[0]?.isWrapped !== true));
    }
    if (anchor >= this.window.last)
      anchorRow = this.cursorRow();
    if (Object.isNull(attachment))
      this.isAttached = false;
    else {
      await this.writeAsync(attachment.snapshot + attachment.pending);
      this.addPlaces(attachment);
      this.window.follow(attachment.stored);
      this.isAttached = true;
      this.isLoaded = true;
    }
    this.places.finishAdding();
    this.markTop();
    const bottom: number = this.terminal.buffer.active.baseY;
    this.terminal.scrollToLine(this.isReturning && this.isAttached ? bottom : Math.min(Math.max(0, anchorRow + offset), bottom));
    this.isReturning = this.isReturning && !this.isAttached;
  }

  private markTop(): void {
    this.top?.dispose();
    this.top = this.terminal.buffer.active.type === Resources.alternateBuffer ? undefined : this.terminal.registerMarker(-this.cursorRow());
  }

  private addPlaces(attachment: TerminalAttachment): void {
    for (const place of attachment.places)
      this.places.add(place, place.row);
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

  private async fetchPageAsync(start: number, end: number): Promise<TerminalLinePage> {
    const page: TerminalLinePage = await this.connection.readLinesAsync(start, end - start);
    return new TerminalLinePage(page.start, page.lines.slice(0, Math.max(0, end - page.start)), page.stored, page.places);
  }
}
