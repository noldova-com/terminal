/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { WebglAddon } from "@xterm/addon-webgl";
import type { IBuffer, IDisposable, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import type { IWebglDimensions, IWebglInternals } from "../interfaces/i-webgl-internals.ts";

/**
 * Gives the styles the line @xterm/addon-webgl stands the letters of the cursor's row on, so that text drawn over the canvas there stands on it too.
 * The addon draws in whole pixels of the screen: its rows are not quite as high as the page's, and the letters stand in them by another rounding than the page's text.
 */
export class LetterBaseline {
  private readonly terminal: Terminal;
  private readonly renderer: IWebglInternals["_renderer"];
  private readonly rendered: IDisposable;
  private readonly context: OffscreenCanvasRenderingContext2D | null = new OffscreenCanvas(1, 1).getContext(Resources.canvasContext);
  private readonly observer: ResizeObserver = new ResizeObserver(t => this.resize(t));
  private boxHeight: number | null = null;
  private font: string = String.empty;
  private rise: number = 0;
  private shown: string = String.empty;

  public constructor(terminal: Terminal, addon: WebglAddon) {
    this.terminal = terminal;
    this.renderer = (addon as unknown as IWebglInternals)._renderer;
    this.rendered = terminal.onRender(() => this.update());
    terminal.element?.classList.add(Resources.canvasLettersClass);
    this.observer.observe(this.renderer._canvas, { box: Resources.devicePixelBox });
    this.update();
  }

  public dispose(): void {
    this.rendered.dispose();
    this.observer.disconnect();
    this.terminal.element?.classList.remove(Resources.canvasLettersClass);
  }

  // The addon, which watches the same box, has fitted its canvas by now, and xterm tells nobody of the drawing that follows.
  private resize(entries: readonly ResizeObserverEntry[]): void {
    for (const { blockSize } of entries.flatMap(t => t.devicePixelContentBoxSize))
      this.boxHeight = blockSize;
    this.update();
  }

  private update(): void {
    const { baseY, cursorY, viewportY }: IBuffer = this.terminal.buffer.active;
    const { device, css }: IWebglDimensions = this.renderer.dimensions;
    const row: number = baseY + cursorY - viewportY;
    // The addon keeps the area it draws in where it was, at the canvas's foot, when the page gives the canvas a pixel more or less.
    const top: number = this.renderer._canvas.height - device.canvas.height + row * device.cell.height;
    const drawn: number = top + Math.round(device.char.top + device.char.height - this.riseOf());
    // A canvas that changes and comes back to the same box isn't fitted to it, and the browser draws it a pixel higher or lower.
    const line: number = Math.round(drawn * (this.boxHeight ?? this.renderer._canvas.height) / this.renderer._canvas.height);
    const shown: string = Resources.formatPixels(line / devicePixelRatio - row * css.cell.height);
    if (shown === this.shown)
      return;
    this.shown = shown;
    this.terminal.element?.style.setProperty(Resources.letterBaselineProperty, shown);
  }

  // How far the line stands above the bottom of a letter's box, in the screen's pixels.
  private riseOf(): number {
    const { fontWeight, fontSize, fontFamily } = this.terminal.options;
    const font: string = Resources.formatCanvasFont(fontWeight, Number(fontSize) * devicePixelRatio, fontFamily);
    if (font !== this.font && !Object.isNull(this.context)) {
      this.font = font;
      this.context.font = font;
      this.context.textBaseline = Resources.canvasTextBaseline;
      this.rise = this.context.measureText(Resources.measuredLetter).alphabeticBaseline;
    }
    return this.rise;
  }
}
