/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IBufferRange, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import { SelectedRows } from "../models/selected-rows.ts";

/**
 * The selected text of a terminal that is drawn anew as older and newer lines load, which clears xterm's selection and ends a drag. The same text is selected
 * again. When its lines are no longer there, the text can still be copied until the person's next key or click, so the key that copies never interrupts instead.
 */
export class PaneSelection {
  private readonly terminal: Terminal;
  private lost: string | null = null;
  /** What waits for the end of the drag that goes on, or null without one. */
  private waiting: (() => void)[] | null = null;

  public constructor(terminal: Terminal) {
    this.terminal = terminal;
  }

  public get isThere(): boolean {
    return this.terminal.hasSelection() || !Object.isNull(this.lost);
  }

  public get text(): string {
    return this.terminal.hasSelection() ? this.terminal.getSelection() : this.lost ?? String.empty;
  }

  public get isDragged(): boolean {
    return !Object.isNull(this.waiting);
  }

  /** Lets go of a text whose lines are gone. */
  public forget(): void {
    this.lost = null;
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

  /** Reads the selection before the terminal is drawn anew, or null without one. */
  public read(): SelectedRows | null {
    const range: IBufferRange | undefined = this.terminal.getSelectionPosition();
    return Object.isUndefined(range) ? null : new SelectedRows(range.start.x, range.start.y, range.end.y - range.start.y, range.end.x,
      this.terminal.getSelection());
  }

  /** Selects the same text again, so many rows further down. A line that was drawn in two pieces, or now is, can move it by one row more or less. */
  public restore(selected: SelectedRows | null, shift: number): void {
    if (Object.isNull(selected))
      return;
    for (const near of [0, -1, 1]) {
      const row: number = selected.row + shift + near;
      if (row < 0)
        continue;
      this.terminal.select(selected.column, row, selected.rows * this.terminal.cols + selected.endColumn - selected.column);
      if (this.terminal.getSelection() === selected.text)
        return;
    }
    this.terminal.clearSelection();
    this.lost = selected.text;
  }

  private release(): void {
    const { waiting } = this;
    this.waiting = null;
    for (const resume of waiting ?? [])
      resume();
  }
}
