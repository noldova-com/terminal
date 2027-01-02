/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IBuffer, IBufferLine, IBufferRange, IMarker, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import { SelectedRows } from "../models/selected-rows.ts";

/**
 * The selected text of a terminal that is drawn anew as older and newer lines load, which clears xterm's selection and ends a drag. The same text is selected
 * again. While the terminal is drawn, and when its lines are no longer there, the text can still be copied until the person's next key or click, so the key that
 * copies never interrupts instead.
 */
export class PaneSelection {
  private readonly terminal: Terminal;
  /** The text that xterm doesn't have selected now, or null without one. */
  private kept: string | null = null;
  /** What is selected again once the terminal is drawn, or null without it. */
  private awaited: SelectedRows | null = null;
  /** What waits for the end of the drag that goes on, or null without one. */
  private waiting: (() => void)[] | null = null;

  public constructor(terminal: Terminal) {
    this.terminal = terminal;
  }

  public get isThere(): boolean {
    return this.terminal.hasSelection() || !Object.isNull(this.kept);
  }

  public get text(): string {
    return this.terminal.hasSelection() ? this.terminal.getSelection() : this.kept ?? String.empty;
  }

  public get isDragged(): boolean {
    return !Object.isNull(this.waiting);
  }

  /** Lets go of a text xterm doesn't have selected, so it isn't selected again either. */
  public forget(): void {
    this.kept = null;
    this.awaited = null;
  }

  public clear(): void {
    this.forget();
    this.terminal.clearSelection();
  }

  /** Follows the drags that start in the pane; `ended` hears of each one's end. Returns what stops it. */
  public follow(host: HTMLElement, ended: () => void): () => void {
    const start = (event: MouseEvent): void => {
      this.forget();
      if (event.button === 0)
        this.waiting ??= [];
    };
    const end = (): void => {
      if (Object.isNull(this.waiting))
        return;
      this.release();
      ended();
    };
    // A button let go where the window doesn't hear of it shows with the next move.
    const move = (event: MouseEvent): void => {
      if ((event.buttons & 1) === 0)
        end();
    };
    host.addEventListener(Resources.mouseDownEvent, start, { capture: true });
    // xterm ends its own drag on the document, before the window hears of it.
    window.addEventListener(Resources.mouseUpEvent, end);
    window.addEventListener(Resources.mouseMoveEvent, move);
    return () => {
      host.removeEventListener(Resources.mouseDownEvent, start, { capture: true });
      window.removeEventListener(Resources.mouseUpEvent, end);
      window.removeEventListener(Resources.mouseMoveEvent, move);
      this.release();
    };
  }

  public async whileDraggedAsync(): Promise<void> {
    const { waiting } = this;
    if (Object.isNull(waiting))
      return;
    await new Promise<void>(resolve => waiting.push(resolve));
    await this.whileDraggedAsync();
  }

  /** Reads the selection before the terminal is drawn anew, or null without one, and keeps its text until `restore`. */
  public read(): SelectedRows | null {
    const range: IBufferRange | undefined = this.terminal.getSelectionPosition();
    if (Object.isUndefined(range))
      return null;
    this.awaited = new SelectedRows(range.start.x, range.start.y, this.terminal.getSelection());
    this.kept = this.awaited.text;
    return this.awaited;
  }

  /**
   * Selects the same text again, so many rows further down, unless it was let go of since. A line that was drawn in two pieces, or now is, can move it by one
   * row more or less.
   */
  public restore(selected: SelectedRows | null, shift: number): void {
    if (Object.isNull(selected) || this.awaited !== selected)
      return;
    const row: number = selected.row + shift;
    this.selectAgain(selected, [row, row - 1, row + 1].map(t => [selected.column, t]));
  }

  /**
   * Gives the terminal another width, where the lines wrap elsewhere, with the same text selected. The line it starts in is followed by its first row, and the
   * place in it by the cells before it.
   */
  public resize(columns: number, rows: number): void {
    const selected: SelectedRows | null = this.read();
    if (Object.isNull(selected)) {
      this.terminal.resize(columns, rows);
      return;
    }
    const { baseY, cursorY }: IBuffer = this.terminal.buffer.active;
    let first: number = selected.row;
    while (this.lineAt(first)?.isWrapped === true)
      first--;
    const before: number = (selected.row - first) * this.terminal.cols + selected.column;
    const start: IMarker = this.terminal.registerMarker(first - baseY - cursorY);
    this.terminal.resize(columns, rows);
    this.selectAgain(selected, [[before % columns, start.line + Math.floor(before / columns)]]);
    start.dispose();
  }

  private selectAgain(selected: SelectedRows, places: readonly (readonly [number, number])[]): void {
    this.awaited = null;
    const lines: readonly string[] = PaneSelection.linesOf(selected.text);
    for (const [column, row] of places) {
      const cells: number = this.cellsOf(lines, column, row);
      if (lines.length === 0 || cells === 0)
        continue;
      this.terminal.select(column, row, cells);
      this.kept = null;
      return;
    }
    this.terminal.clearSelection();
  }

  /** How many cells these lines cover from a place on, or 0 where the terminal shows another text. */
  private cellsOf(lines: readonly string[], column: number, row: number): number {
    let next: number = row;
    for (const [index, text] of lines.entries()) {
      // An empty last line is compared as a whole one, since a selection can't end at a row's start.
      const isEnd: boolean = index === lines.length - 1 && text !== String.empty;
      let shown: string = String.empty;
      let from: number = index === 0 ? column : 0;
      for (let line: IBufferLine | undefined = this.lineAt(next); ; line = this.lineAt(next), from = 0) {
        if (Object.isUndefined(line))
          return 0;
        const before: string = shown;
        shown += PaneSelection.textOf(line, from, this.terminal.cols);
        if (isEnd && shown.length >= text.length) {
          let end: number = from;
          while (before.length + PaneSelection.textOf(line, from, end).length < text.length)
            end++;
          // The second cell of a wide character belongs to it.
          if (line.getCell(end)?.getWidth() === 0)
            end++;
          return shown.startsWith(text) ? (next - row) * this.terminal.cols + end - column : 0;
        }
        next++;
        if (this.lineAt(next)?.isWrapped !== true)
          break;
      }
      if (shown.replace(Resources.endBlanks, String.empty) !== text)
        return 0;
    }
    return (next - row) * this.terminal.cols - column;
  }

  /** The row, or undefined past either end, where xterm would give one from the other end of a full terminal. */
  private lineAt(row: number): IBufferLine | undefined {
    const buffer: IBuffer = this.terminal.buffer.active;
    return row >= 0 && row < buffer.length ? buffer.getLine(row) : undefined;
  }

  /** What a row shows between two columns, as xterm gives a selection's text. */
  private static textOf(line: IBufferLine, from: number, to: number): string {
    return line.translateToString(true, from, to).replaceAll(Resources.nonBreakingSpace, Resources.space);
  }

  /** The lines of a selected text, without the blanks at their ends, which the stored lines don't have, and without a last line break. */
  private static linesOf(text: string): readonly string[] {
    const lines: string[] = text.split(Resources.lineBreaks).map(t => t.replace(Resources.endBlanks, String.empty));
    return lines.at(-1) === String.empty ? lines.slice(0, -1) : lines;
  }

  private release(): void {
    const { waiting } = this;
    this.waiting = null;
    for (const resume of waiting ?? [])
      resume();
  }
}
