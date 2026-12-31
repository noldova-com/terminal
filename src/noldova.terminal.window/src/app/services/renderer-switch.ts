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
import { ClearCells } from "./clear-cells.ts";
import { LetterBaseline } from "./letter-baseline.ts";
import { LetterWeight } from "./letter-weight.ts";

export class RendererSwitch {
  private readonly terminal: Terminal;
  private readonly log: (message: string) => void;
  private webgl: WebglAddon | null = null;
  private baseline: LetterBaseline | null = null;
  private weight: LetterWeight | null = null;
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
      addon.onContextLoss(() => this.lose());
      this.terminal.loadAddon(addon);
      this.webgl = addon;
      ClearCells.apply(addon, () => this.terminal.options.allowTransparency === true);
      this.weight = new LetterWeight(this.terminal, addon);
      this.baseline = new LetterBaseline(this.terminal, addon);
    }
    catch (error) {
      this.fallBack(Resources.formatWebglFailed(error));
    }
  }

  public hide(): void {
    if (Object.isNull(this.webgl))
      return;
    const webgl: WebglAddon = this.webgl;
    this.webgl = null;
    this.baseline?.dispose();
    this.baseline = null;
    this.weight?.dispose();
    this.weight = null;
    const { element, textarea } = this.terminal;
    const isFocused: boolean = element?.classList.contains(Resources.xtermFocusClass) === true;
    const isComposing: boolean = !Object.isNull(element?.querySelector(Resources.xtermCompositionSelector) ?? null);
    const contexts: readonly WebGL2RenderingContext[] = this.contexts();
    try {
      if (Object.isUndefined(textarea) || !isFocused || isComposing)
        webgl.dispose();
      else
        this.disposeFocused(webgl, textarea);
    }
    finally {
      for (const context of contexts)
        context.getExtension(Resources.loseContextExtension)?.loseContext();
    }
  }

  // @xterm/addon-webgl 0.19.0 leaves its context to the garbage collection, and until then it counts among the 16 a window can have.
  private contexts(): readonly WebGL2RenderingContext[] {
    const canvases: readonly HTMLCanvasElement[] = [...this.terminal.element?.querySelectorAll(Resources.canvasTag) ?? []];
    return canvases.map(t => t.getContext(Resources.webglContext)).filter(t => !Object.isNull(t));
  }

  // @xterm/addon-webgl 0.19.0 leaves its cursor's blink timer running when it is disposed, and only a blur stops it in every case.
  // While text is being composed there is no blur, since xterm would drop that text, and the timer runs on.
  // This goes away with the addon's first stable release that stops the timer itself (noldova-com/terminal#462).
  private disposeFocused(webgl: WebglAddon, textarea: HTMLTextAreaElement): void {
    const { options } = this.terminal;
    const isStdinDisabled: boolean = options.disableStdin === true;
    const text: string = textarea.value;
    options.disableStdin = true;
    try {
      textarea.dispatchEvent(new FocusEvent(Resources.blurEvent));
      webgl.dispose();
    }
    finally {
      textarea.value = text;
      if (document.activeElement === textarea)
        textarea.dispatchEvent(new FocusEvent(Resources.focusEvent));
      options.disableStdin = isStdinDisabled;
    }
  }

  /** The terminal draws with the DOM renderer until it is shown the next time. */
  private lose(): void {
    this.hide();
    this.log(Resources.contextLost);
  }

  private fallBack(message: string): void {
    this.hasFailed = true;
    this.hide();
    this.log(message);
  }
}
