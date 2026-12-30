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
 * Here the canvas is on the page before any letter is drawn. This needs another look when the addon's pin moves.
 */
export class LetterWeight {
  public static apply(addon: WebglAddon, terminal: Terminal, isShown: () => boolean): void {
    LetterWeight.place(addon, terminal);
    // The addon tells of its new letters just before it takes them, and draws none until the browser is idle.
    addon.onChangeTextureAtlas(() => queueMicrotask(() => {
      if (isShown())
        LetterWeight.place(addon, terminal);
    }));
  }

  private static place(addon: WebglAddon, terminal: Terminal): void {
    const canvas: HTMLCanvasElement | undefined = (addon as unknown as IWebglInternals)._renderer._charAtlas?._tmpCanvas;
    // Terminals that look the same share one canvas, which stays where it is as long as it is on the page.
    if (Object.isUndefined(canvas) || canvas.isConnected)
      return;
    canvas.style.display = Resources.noDisplay;
    terminal.element?.append(canvas);
  }
}
