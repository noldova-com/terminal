/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources, TerminalSize } from "@noldova/terminal.protocol";
import type { FitAddon, ITerminalDimensions } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";

import { RendererSwitch } from "./renderer-switch.ts";

export class PaneFitter {
  private readonly terminal: Terminal;
  private readonly fit: FitAddon;
  private readonly resized: (size: TerminalSize) => void;
  private readonly isSizing: () => boolean;
  private readonly fixedRows: () => number | null;
  private readonly isShown: () => boolean;
  private readonly measured: (size: TerminalSize) => void;
  private frame: number | null = null;
  private hasReported: boolean = false;
  private isAsked: boolean = false;
  private followed: TerminalSize | null = null;
  private readonly holds: Set<object> = new Set<object>();

  public constructor(terminal: Terminal, fit: FitAddon, resized: (size: TerminalSize) => void, isSizing: () => boolean, fixedRows: () => number | null,
    isShown: () => boolean, measured: (size: TerminalSize) => void = () => undefined) {
    this.terminal = terminal;
    this.fit = fit;
    this.resized = resized;
    this.isSizing = isSizing;
    this.fixedRows = fixedRows;
    this.isShown = isShown;
    this.measured = measured;
  }

  public request(): void {
    if (Object.isNull(this.frame))
      this.frame = requestAnimationFrame(() => this.fitNow());
  }

  public requestReport(): void {
    this.hasReported = false;
    this.request();
  }

  /** Takes the size another pane gave the same terminal. */
  public follow(size: TerminalSize): void {
    if (this.holds.size > 0)
      this.followed = size;
    else
      this.resize(size);
  }

  /** Keeps the size until the returned function runs: a text wraps, and its rows are counted, at the size it was made for. */
  public hold(): () => void {
    const hold: object = {};
    this.holds.add(hold);
    return () => {
      if (this.holds.delete(hold))
        this.fitHeld();
    };
  }

  /** Ends every hold, such as one of a connection that closed while it was drawn. */
  public releaseAll(): void {
    this.holds.clear();
    this.fitHeld();
  }

  public dispose(): void {
    if (!Object.isNull(this.frame))
      cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  private fitNow(): void {
    this.frame = null;
    this.isAsked = this.holds.size > 0;
    if (this.isAsked || !this.isSizing())
      return;
    const proposed: ITerminalDimensions | undefined = this.fit.proposeDimensions();
    const rows: number = Object.isUndefined(proposed) ? Number.NaN : this.fixedRows() ?? proposed.rows;
    if (Object.isUndefined(proposed) || !Number.isFinite(proposed.cols) || !Number.isFinite(rows)) {
      if (!this.hasReported && !this.isShown())
        this.report(new TerminalSize(this.terminal.cols, this.terminal.rows));
      return;
    }
    const size: TerminalSize = new TerminalSize(PaneFitter.clamp(proposed.cols, ProtocolResources.minimumColumns, ProtocolResources.maximumColumns),
      PaneFitter.clamp(rows, ProtocolResources.minimumRows, ProtocolResources.maximumRows));
    // Also a size the terminal has already, as after it showed first in a pane out of view.
    if (this.isShown())
      this.measured(size);
    if (size.columns === this.terminal.cols && size.rows === this.terminal.rows && this.hasReported)
      return;
    this.report(size);
  }

  private fitHeld(): void {
    if (this.holds.size > 0)
      return;
    const followed: TerminalSize | null = this.followed;
    this.followed = null;
    if (!Object.isNull(followed))
      this.resize(followed);
    if (this.isAsked)
      this.fitNow();
  }

  private static clamp(value: number, least: number, most: number): number {
    return Math.min(Math.max(value, least), most);
  }

  private report(size: TerminalSize): void {
    this.hasReported = true;
    this.resize(size);
    this.resized(size);
  }

  /** Rows cut from the top while lines wrap anew would move every marker below them to another line, so the terminal first gets room for all rows and is cut after. */
  private resize(size: TerminalSize): void {
    if (size.columns === this.terminal.cols && size.rows === this.terminal.rows)
      return;
    const scrollback: number = Number(this.terminal.options.scrollback);
    const room: number = this.terminal.buffer.normal.length * Math.ceil(this.terminal.cols / size.columns);
    const isCut: boolean = size.columns < this.terminal.cols && room > scrollback + size.rows;
    if (isCut)
      this.terminal.options.scrollback = room;
    this.terminal.resize(size.columns, size.rows);
    if (isCut)
      this.terminal.options.scrollback = scrollback;
    // A canvas that got another size is empty until it is drawn again, which would show for one frame.
    RendererSwitch.drawNow(this.terminal);
  }
}
