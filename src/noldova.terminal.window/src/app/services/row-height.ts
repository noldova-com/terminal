/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import type { IXtermCore } from "../interfaces/i-xterm-core.ts";

/** Gives a terminal's rows the height the code editor gives a line of the same font size. */
export class RowHeight {
  private readonly terminal: Terminal;
  private readonly core: IXtermCore;
  private readonly changed: () => void;

  public constructor(terminal: Terminal, changed: () => void) {
    this.terminal = terminal;
    this.core = (terminal as unknown as { readonly _core: IXtermCore })._core;
    this.changed = changed;
    this.core.optionsService.onMultipleOptionChange([...Resources.rowHeightOptions], () => this.fit());
    this.core._coreBrowserService.onDprChange(() => this.fit());
  }

  public fit(): void {
    const wanted: number = this.readWanted();
    const { dpr } = this.core._coreBrowserService;
    const letters: number = Math.ceil(this.core._charSizeService.height * dpr);
    if (!(wanted > 0) || letters === 0)
      return;
    // xterm multiplies the letters' height by this and cuts to whole pixels of the screen; the small rest keeps the cut from taking one more.
    const lineHeight: number = Math.max(1, (Math.round(wanted * dpr) + Resources.rowHeightRest) / letters);
    if (this.terminal.options.lineHeight === lineHeight)
      return;
    this.terminal.options.lineHeight = lineHeight;
    this.changed();
  }

  private readWanted(): number {
    const probe: HTMLElement = document.createElement("span");
    probe.style.cssText = Resources.formatRowHeightProbe(this.terminal.options.fontSize ?? Resources.defaultFontSize);
    this.terminal.element?.append(probe);
    const wanted: number = Number.parseFloat(getComputedStyle(probe).lineHeight);
    probe.remove();
    return wanted;
  }
}
