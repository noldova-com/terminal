/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { WebglAddon } from "@xterm/addon-webgl";
import type { Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";

export class RendererSwitch {
  private readonly terminal: Terminal;
  private readonly log: (message: string) => void;
  private webgl: WebglAddon | null = null;
  private hasFailed: boolean = false;

  public constructor(terminal: Terminal, log: (message: string) => void) {
    this.terminal = terminal;
    this.log = log;
  }

  public get isWebgl(): boolean {
    return !Object.isNull(this.webgl);
  }

  public show(): void {
    if (!Object.isNull(this.webgl) || this.hasFailed)
      return;
    try {
      const addon: WebglAddon = new WebglAddon();
      addon.onContextLoss(() => this.fallBack(Resources.contextLost));
      this.terminal.loadAddon(addon);
      this.webgl = addon;
    }
    catch (error) {
      this.fallBack(Resources.formatWebglFailed(error));
    }
  }

  public hide(): void {
    if (Object.isNull(this.webgl))
      return;
    if (this.terminal.element?.classList.contains(Resources.xtermFocusClass) === true)
      this.disposeFocused(this.webgl);
    else
      this.webgl.dispose();
    this.webgl = null;
  }

  private disposeFocused(webgl: WebglAddon): void {
    const isStdinDisabled: boolean = this.terminal.options.disableStdin === true;
    this.terminal.options.disableStdin = true;
    this.tellFocus(Resources.blurEvent);
    webgl.dispose();
    this.tellFocus(Resources.focusEvent);
    this.terminal.options.disableStdin = isStdinDisabled;
  }

  private tellFocus(change: string): void {
    this.terminal.textarea?.dispatchEvent(new FocusEvent(change));
  }

  private fallBack(message: string): void {
    this.hasFailed = true;
    this.hide();
    this.log(message);
  }
}
