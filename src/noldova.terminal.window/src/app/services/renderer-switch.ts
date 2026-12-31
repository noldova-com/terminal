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
import type { IXtermCore } from "../interfaces/i-xterm-core.ts";
import { ClearCells } from "./clear-cells.ts";
import { LetterBaseline } from "./letter-baseline.ts";
import { LetterWeight } from "./letter-weight.ts";

export class RendererSwitch {
  /** The ones that were left and still draw with WebGL, the one left first at the start. */
  private static readonly left: Set<RendererSwitch> = new Set<RendererSwitch>();

  private readonly terminal: Terminal;
  private readonly log: (message: string) => void;
  private webgl: WebglAddon | null = null;
  private baseline: LetterBaseline | null = null;
  private weight: LetterWeight | null = null;
  private hasFailed: boolean = false;
  private looking: ReturnType<typeof setTimeout> | undefined = undefined;
  private readonly concealed = (): void => {
    if (document.hidden)
      this.hide();
  };

  public constructor(terminal: Terminal, log: (message: string) => void) {
    this.terminal = terminal;
    this.log = log;
  }

  public get isWebgl(): boolean {
    return !Object.isNull(this.webgl);
  }

  /**
   * Draws what the terminal shows into the frame that is being made, where xterm waits for the next one. While a program holds its picture back, with
   * synchronized output, xterm draws nothing until the program is done, a second at most.
   */
  public static drawNow(terminal: Terminal): void {
    if (terminal.element?.checkVisibility() !== true)
      return;
    const { _renderService: drawing } = (terminal as unknown as { readonly _core: IXtermCore })._core;
    // xterm hears a little late that a terminal is in view again, and would give the canvas its new size, which empties it, only then.
    drawing._pausedResizeTask.flush();
    drawing._renderRows(0, terminal.rows - 1);
  }

  public show(): void {
    this.stay();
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
      // The new canvas is empty until the next frame, which would show for one frame.
      RendererSwitch.drawNow(this.terminal);
    }
    catch (error) {
      this.fallBack(Resources.formatWebglFailed(error));
    }
  }

  /**
   * Gives the drawing up once the terminal is off the screen: a window may show a tab that was left until the next one has loaded, and on while the person
   * goes through several that load. An app may also leave a terminal on the page for good, and a window has only so many WebGL contexts, so when too many
   * were left, the first one gives its drawing up.
   */
  public leave(): void {
    if (Object.isNull(this.webgl) || RendererSwitch.left.has(this))
      return;
    RendererSwitch.left.add(this);
    document.addEventListener(Resources.visibilityChangeEvent, this.concealed);
    // One that went off the screen since its last look doesn't count, or one that still shows would give its drawing up for it.
    for (const left of [...RendererSwitch.left])
      left.look();
    for (const first of [...RendererSwitch.left].slice(0, -Resources.maximumLeftRenderers))
      first.hide();
  }

  public hide(): void {
    this.stay();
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

  private look(): void {
    clearTimeout(this.looking);
    if (document.hidden || this.terminal.element?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) !== true)
      this.hide();
    else
      this.looking = setTimeout(() => this.look(), Resources.leavingMilliseconds);
  }

  private stay(): void {
    clearTimeout(this.looking);
    RendererSwitch.left.delete(this);
    document.removeEventListener(Resources.visibilityChangeEvent, this.concealed);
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
