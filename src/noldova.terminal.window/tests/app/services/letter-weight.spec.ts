/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RendererSwitch } from "../../../src/app/services/renderer-switch.ts";

/** A terminal on a page that thins its letters, whose letters are drawn ahead only when the test says so. */
class LetterHarness {
  public readonly terminal: Terminal = new Terminal({ cursorInactiveStyle: "none", fontSize: 13 });
  public readonly renderer: RendererSwitch = new RendererSwitch(this.terminal, t => this.logs.push(t));
  public readonly logs: string[] = [];
  private readonly host: HTMLElement = document.createElement("div");

  public constructor(size: string = "20rem") {
    this.host.style.cssText = `inline-size: ${size}; block-size: ${size}; -webkit-font-smoothing: antialiased`;
    document.body.append(this.host);
    this.terminal.open(this.host);
  }

  public get letterCanvases(): readonly HTMLCanvasElement[] {
    return [...this.host.querySelectorAll<HTMLCanvasElement>(".xterm > canvas")];
  }

  public get isOnPage(): boolean {
    return this.host.isConnected;
  }

  public get canvasCount(): number {
    return this.host.querySelectorAll("canvas").length;
  }

  public writeAsync(data: string): Promise<void> {
    return new Promise(resolve => this.terminal.write(data, resolve));
  }

  /** The picture the terminal draws next, before the browser clears its canvas. */
  public readPictureAsync(): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const drawn: { dispose(): void } = this.terminal.onRender(() => {
        drawn.dispose();
        try {
          resolve(this.readPicture());
        }
        catch (error) {
          reject(error);
        }
      });
      this.terminal.refresh(0, this.terminal.rows - 1);
    });
  }

  public dispose(): void {
    try {
      this.renderer.hide();
    }
    finally {
      try {
        this.terminal.dispose();
      }
      finally {
        this.host.remove();
      }
    }
  }

  private readPicture(): Uint8Array {
    const gl: WebGL2RenderingContext | null = this.host.querySelector<HTMLCanvasElement>(".xterm-screen > canvas:last-of-type")?.getContext("webgl2") ?? null;
    if (Object.isNull(gl))
      throw new Error("The terminal drew no canvas.");
    const pixels: Uint8Array = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  }
}

describe("LetterWeight", () => {
  const harnesses: LetterHarness[] = [];
  const idle: IdleRequestCallback[] = [];

  function createHarness(size?: string): LetterHarness {
    const harness: LetterHarness = new LetterHarness(size);
    harnesses.push(harness);
    return harness;
  }

  function drawAhead(): void {
    for (const callback of idle.splice(0))
      callback({ didTimeout: false, timeRemaining: () => 1_000 });
  }

  async function readAsync(isAhead: boolean, isChanged: boolean): Promise<Uint8Array> {
    const harness: LetterHarness = createHarness();
    await harness.writeAsync("plain text");
    harness.renderer.show();
    if (isChanged) {
      await harness.readPictureAsync();
      harness.terminal.options.theme = { background: "#1f1f1f" };
      await Promise.resolve();
    }
    if (isAhead) {
      expect(idle.length).toBeGreaterThan(0);
      drawAhead();
    }
    const picture: Uint8Array = await harness.readPictureAsync();
    harness.dispose();
    harnesses.pop();
    idle.length = 0;
    return picture;
  }

  beforeEach(() => {
    vi.spyOn(window, "requestIdleCallback").mockImplementation(t => idle.push(t));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    idle.length = 0;
    const failures: unknown[] = [];
    for (const harness of harnesses.splice(0))
      try {
        harness.dispose();
      }
      catch (error) {
        failures.push(error);
      }
    expect(failures).toEqual([]);
  });

  it.each([
    ["at the start", false],
    ["after its colors change", true]
  ])("draws the same letters whether they are drawn ahead or with the first picture, %s", async (_, isChanged) => {
    const ahead: Uint8Array = await readAsync(true, isChanged);
    const together: Uint8Array = await readAsync(false, isChanged);

    // Without letters there are only two values: the gray background's and the full opacity.
    expect(new Set(together).size).toBeGreaterThan(2);
    expect([ahead.length, ahead.findIndex((t, index) => t !== together[index])]).toEqual([together.length, -1]);
  });

  it("keeps the canvas the letters are drawn on out of sight, and one for terminals that look the same", () => {
    const first: LetterHarness = createHarness();
    const second: LetterHarness = createHarness();

    first.renderer.show();
    second.renderer.show();

    expect([first, second].map(t => t.letterCanvases.map(s => s.getClientRects().length))).toEqual([[0], []]);
  });

  it.each([
    ["the first one, which put it on the page", false],
    ["the second one, which drew a new letter", true]
  ])("draws the same letters in the terminal that stays when the canvas was in %s, and leaves none after the last one", async (_, isSecond) => {
    const alone: Uint8Array = await readAsync(false, false);
    const first: LetterHarness = createHarness();
    const second: LetterHarness = createHarness();
    first.renderer.show();
    second.renderer.show();
    if (isSecond) {
      await second.writeAsync("#");
      await second.readPictureAsync();
    }
    const closing: LetterHarness = isSecond ? second : first;
    const staying: LetterHarness = isSecond ? first : second;
    expect([closing, staying].map(t => t.letterCanvases.length)).toEqual([1, 0]);

    closing.dispose();
    expect(staying.letterCanvases.map(t => t.getClientRects().length)).toEqual([0]);
    expect(idle.length).toBeGreaterThan(0);
    drawAhead();
    await staying.writeAsync("plain text");
    const picture: Uint8Array = await staying.readPictureAsync();
    staying.renderer.hide();

    expect([picture.length, picture.findIndex((t, index) => t !== alone[index])]).toEqual([alone.length, -1]);
    expect(staying.canvasCount).toBe(0);
  });

  it("fails a picture of a terminal without a canvas at the read", async () => {
    await expect(createHarness().readPictureAsync()).rejects.toThrow("The terminal drew no canvas.");
  });

  it("takes a terminal off the page also when hiding its renderer fails", () => {
    const harness: LetterHarness = createHarness();
    const failure: Error = new Error("The renderer didn't hide.");
    vi.spyOn(harness.renderer, "hide").mockImplementationOnce(() => {
      throw failure;
    });

    expect(() => harness.dispose()).toThrow(failure);
    expect(harness.isOnPage).toBe(false);
  });

  it("shows a terminal that has no size yet", () => {
    const harness: LetterHarness = createHarness("0");

    harness.renderer.show();

    expect([harness.renderer.isWebgl, harness.logs]).toEqual([true, []]);
  });

  it("leaves no canvas when the terminal hides just after its colors changed", async () => {
    const harness: LetterHarness = createHarness();
    harness.renderer.show();

    harness.terminal.options.theme = { background: "#1f1f1f" };
    harness.renderer.hide();
    await Promise.resolve();

    expect(harness.canvasCount).toBe(0);
  });
});
