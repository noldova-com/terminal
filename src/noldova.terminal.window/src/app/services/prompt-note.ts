/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IBuffer, Terminal } from "@xterm/xterm";

/** A piece of a row: plain text, a warning, or something to press, whose key stands before or after it. */
export type NotePart = { readonly text: string; readonly isWarning?: boolean; readonly press?: () => void };

/** Small rows under the prompt. Without room there, a quiet one stands at the prompt row's end, and an answer moves the terminal's content up. */
export class PromptNote {
  private static readonly gap: number = 3;
  private readonly terminal: Terminal;
  private readonly container: HTMLElement;
  private element: HTMLElement | null = null;
  private isQuiet: boolean = true;
  private shown: string = "";

  public constructor(terminal: Terminal, container: HTMLElement) {
    this.terminal = terminal;
    this.container = container;
  }

  public show(rows: readonly (readonly NotePart[])[], isQuiet: boolean): void {
    const shown: string = JSON.stringify([rows, isQuiet]);
    if (shown !== this.shown || Object.isNull(this.element)) {
      this.hide();
      const element: HTMLElement = document.createElement("div");
      element.className = `nol-terminal-note${isQuiet ? " nol-terminal-note-quiet" : ""}`;
      if (!isQuiet)
        element.role = "status";
      element.append(...rows.map(t => PromptNote.toRow(t)));
      // A press leaves the focus in the terminal.
      element.addEventListener("mousedown", t => t.preventDefault());
      this.container.append(element);
      this.element = element;
      this.shown = shown;
      this.isQuiet = isQuiet;
    }
    this.place();
  }

  public hide(): void {
    this.element?.remove();
    this.element = null;
    this.shown = "";
    this.move(0);
  }

  /** Puts it where the prompt is now. */
  public place(): void {
    const element: HTMLElement | null = this.element;
    const screen: Element | null = this.container.querySelector(".xterm-screen");
    if (Object.isNull(element) || Object.isNull(screen))
      return;
    this.move(0);
    const buffer: IBuffer = this.terminal.buffer.active;
    element.hidden = buffer.viewportY !== buffer.baseY;
    if (element.hidden)
      return;
    const pane: DOMRect = this.container.getBoundingClientRect(), cells: DOMRect = screen.getBoundingClientRect();
    const rowHeight: number = cells.height / this.terminal.rows;
    const rowTop: number = cells.top - pane.top + buffer.cursorY * rowHeight;
    const top: number = rowTop + rowHeight + PromptNote.gap;
    element.style.insetInlineStart = `calc(${cells.left - pane.left}px - 0.375rem)`;
    element.style.insetInlineEnd = "";
    element.style.top = `${top}px`;
    const isClear: boolean = Array.from({ length: this.terminal.rows - buffer.cursorY - 1 }, (_, t) => buffer.getLine(buffer.baseY + buffer.cursorY + 1 + t))
      .every(t => (t?.translateToString(true).trim() ?? "") === "");
    const missing: number = top + element.offsetHeight + PromptNote.gap - pane.height;
    if (missing <= 0 && (isClear || !this.isQuiet))
      return;
    const lineEnd: number = cells.left - pane.left + (buffer.cursorX + 2) * cells.width / this.terminal.cols;
    if (this.isQuiet && lineEnd + element.offsetWidth < cells.right - pane.left) {
      element.style.insetInlineStart = "auto";
      element.style.insetInlineEnd = `${pane.right - cells.right}px`;
      element.style.top = `${rowTop + (rowHeight - element.offsetHeight) / 2}px`;
    }
    else if (this.isQuiet)
      element.hidden = true;
    else {
      element.style.top = `${top - Math.max(0, missing)}px`;
      this.move(Math.max(0, missing));
    }
  }

  private move(pixels: number): void {
    const content: HTMLElement | null = this.container.querySelector<HTMLElement>(".xterm");
    if (!Object.isNull(content))
      content.style.transform = pixels === 0 ? "" : `translateY(${-pixels}px)`;
  }

  private static toRow(parts: readonly NotePart[]): HTMLElement {
    const row: HTMLElement = document.createElement("div");
    row.append(...parts.map(({ text, isWarning, press }) => {
      const part: HTMLElement = document.createElement(Object.isUndefined(press) ? "span" : "button");
      part.textContent = text;
      if (isWarning === true)
        part.className = "nol-terminal-note-warning";
      if (part instanceof HTMLButtonElement && !Object.isUndefined(press)) {
        part.type = "button";
        part.tabIndex = -1;
        part.addEventListener("click", press);
      }
      return part;
    }));
    return row;
  }
}
