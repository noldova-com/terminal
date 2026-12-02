/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IBuffer, IDisposable, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";

export class PaneScrollbar {
  private readonly terminal: Terminal;
  private readonly bar: HTMLElement;
  private readonly range: HTMLElement;
  private readonly subscriptions: readonly IDisposable[];
  private height: number = Number.NaN;
  private frame: number | null = null;
  private moved: number | null = null;
  private placed: number = 0;
  private readonly scheduled = (): void => {
    this.frame = null;
    if (this.bar.scrollTop !== this.placed)
      this.follow();
    this.sync();
  };
  private readonly scrolled = (): void => this.follow();
  private readonly focused = (): void => this.terminal.focus();

  public constructor(terminal: Terminal, bar: HTMLElement) {
    this.terminal = terminal;
    this.bar = bar;
    this.range = document.createElement(Resources.scrollbarRangeTag);
    bar.replaceChildren(this.range);
    this.subscriptions = [
      terminal.onScroll(() => this.request()),
      terminal.onResize(() => this.request()),
      terminal.onWriteParsed(() => this.request()),
      terminal.buffer.onBufferChange(() => this.request())
    ];
    bar.addEventListener(Resources.scrollEvent, this.scrolled, { passive: true });
    bar.addEventListener(Resources.focusEvent, this.focused);
    this.sync();
  }

  public sync(): void {
    const buffer: IBuffer = this.terminal.buffer.active;
    const row: number = this.bar.clientHeight / this.terminal.rows;
    const height: number = row * buffer.length;
    if (this.height !== height) {
      this.height = height;
      this.range.style.height = Resources.formatPixels(height);
    }
    if (row > 0 && Math.round(this.bar.scrollTop / row) !== buffer.viewportY) {
      this.bar.scrollTop = buffer.viewportY * row;
      this.moved = this.bar.scrollTop;
    }
    this.placed = this.bar.scrollTop;
  }

  public dispose(): void {
    if (!Object.isNull(this.frame))
      cancelAnimationFrame(this.frame);
    this.frame = null;
    for (const subscription of this.subscriptions)
      subscription.dispose();
    this.bar.removeEventListener(Resources.scrollEvent, this.scrolled);
    this.bar.removeEventListener(Resources.focusEvent, this.focused);
  }

  private request(): void {
    if (Object.isNull(this.frame))
      this.frame = requestAnimationFrame(this.scheduled);
  }

  private follow(): void {
    const row: number = this.bar.clientHeight / this.terminal.rows;
    if (row === 0)
      return;
    if (this.height !== row * this.terminal.buffer.active.length) {
      this.sync();
      return;
    }
    if (this.bar.scrollTop === this.moved) {
      this.moved = null;
      return;
    }
    this.placed = this.bar.scrollTop;
    const line: number = Math.round(this.bar.scrollTop / row);
    if (line !== this.terminal.buffer.active.viewportY)
      this.terminal.scrollToLine(line);
  }
}
