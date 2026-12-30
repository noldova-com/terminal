/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { WebglAddon } from "@xterm/addon-webgl";
import type { Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import type { IWebglInternals } from "../interfaces/i-webgl-internals.ts";

/**
 * Gives every letter the page's font smoothing, which on macOS decides how thick it is. @xterm/addon-webgl 0.19.0 draws letters on a canvas it puts on the
 * page only with the first picture, and draws the common ones ahead whenever the browser is idle: those it drew before that picture came out thicker than the rest.
 * Here the canvas is on the page before any letter is drawn, and stays there while a shown terminal uses it. This needs another look when the addon's pin moves.
 */
export class LetterWeight {
  /** Those of the terminals the addon draws now. Ones that look the same share the canvas, which is in one of them. */
  private static readonly shown: Set<LetterWeight> = new Set<LetterWeight>();
  private readonly terminal: Terminal;
  private readonly addon: WebglAddon;

  public constructor(terminal: Terminal, addon: WebglAddon) {
    this.terminal = terminal;
    this.addon = addon;
    this.place();
    LetterWeight.shown.add(this);
    // The addon tells of its new letters just before it takes them, and draws none until the browser is idle.
    addon.onChangeTextureAtlas(() => queueMicrotask(() => {
      if (LetterWeight.shown.has(this))
        this.place();
    }));
  }

  /** Hands the canvas to another terminal that still draws its letters on it. */
  public dispose(): void {
    LetterWeight.shown.delete(this);
    for (const other of LetterWeight.shown)
      other.place();
  }

  private place(): void {
    const canvas: HTMLCanvasElement | undefined = (this.addon as unknown as IWebglInternals)._renderer._charAtlas?._tmpCanvas;
    if (Object.isUndefined(canvas) || canvas.isConnected && [...LetterWeight.shown].some(t => t.terminal.element?.contains(canvas) === true))
      return;
    canvas.style.display = Resources.noDisplay;
    this.terminal.element?.append(canvas);
  }
}
