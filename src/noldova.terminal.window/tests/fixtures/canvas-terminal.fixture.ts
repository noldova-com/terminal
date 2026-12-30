/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";

import { Resources } from "../../src/resources.ts";

/** A terminal on the page that draws its letters on a canvas. */
export class CanvasTerminal {
  public readonly terminal: Terminal = new Terminal({ fontSize: 13 });
  public readonly addon: WebglAddon = new WebglAddon();
  private readonly host: HTMLElement = document.createElement("div");

  public constructor() {
    this.host.style.inlineSize = "40rem";
    this.host.style.blockSize = "20rem";
    document.body.append(this.host);
    this.terminal.open(this.host);
    this.terminal.loadAddon(this.addon);
  }

  public get canvas(): HTMLCanvasElement | undefined {
    return [...this.host.querySelectorAll<HTMLCanvasElement>(".xterm-screen > canvas")].at(-1);
  }

  public get line(): number {
    return Number.parseFloat(this.host.querySelector<HTMLElement>(".xterm")?.style.getPropertyValue(Resources.letterBaselineProperty) ?? "");
  }

  public get isMarked(): boolean {
    return !Object.isNull(this.host.querySelector(`.${Resources.canvasLettersClass}`));
  }

  public close(): void {
    this.terminal.dispose();
    this.host.remove();
  }
}
