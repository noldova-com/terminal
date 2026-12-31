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
import { afterEach, describe, expect, it, type MockInstance, vi } from "vitest";

import { ClearCells } from "../../../src/app/services/clear-cells.ts";
import { RendererSwitch } from "../../../src/app/services/renderer-switch.ts";
import { Resources } from "../../../src/resources.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

const LINK_START: string = "\x1b]8;;https://example.com\x07";
const LINK_END: string = "\x1b]8;;\x07";

class Picture {
  public readonly width: number;
  public readonly height: number;
  public readonly pixels: Uint8Array;

  public constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height * 4);
  }

  public alphaAt(left: number, top: number): number {
    return this.pixels[((this.height - top) * this.width + left) * 4 + 3] ?? 0;
  }
}

class RendererHarness {
  public readonly host: HTMLElement = document.createElement("div");
  public readonly terminal: Terminal;
  public readonly logs: string[] = [];
  public readonly renderer: RendererSwitch;

  public constructor(cursorBlink: boolean) {
    this.terminal = new Terminal({ cursorBlink });
    this.renderer = new RendererSwitch(this.terminal, t => this.logs.push(t));
  }

  public open(): void {
    this.host.style.inlineSize = "40rem";
    this.host.style.blockSize = "20rem";
    document.body.append(this.host);
    this.terminal.open(this.host);
  }

  public get canvasCount(): number {
    return this.host.querySelectorAll("canvas").length;
  }

  public contextLostAsync(): Promise<void> {
    if (Object.isNull(this.host.querySelector("canvas")))
      throw new Error("The terminal drew no canvas to lose.");
    return new Promise<void>(resolve => this.host.addEventListener("webglcontextlost", () => resolve(), { capture: true, once: true }));
  }

  public get contexts(): readonly WebGL2RenderingContext[] {
    return [...this.host.querySelectorAll("canvas")].map(t => t.getContext("webgl2")).filter(t => !Object.isNull(t));
  }

  public loseContext(): void {
    for (const context of this.contexts)
      context.getExtension("WEBGL_lose_context")?.loseContext();
  }

  public async restoreContextAsync(): Promise<void> {
    const extension: WEBGL_lose_context | null = this.contexts[0]?.getExtension("WEBGL_lose_context") ?? null;
    if (Object.isNull(extension))
      throw new Error("The terminal drew no canvas to lose.");
    let isRestored: boolean = false;
    this.host.addEventListener("webglcontextrestored", () => isRestored = true, { capture: true, once: true });
    const lost: Promise<void> = this.contextLostAsync();
    extension.loseContext();
    await lost;
    // The browser gives a context back only once the event of its loss has ended.
    await vi.waitFor(() => {
      if (!isRestored)
        extension.restoreContext();
      expect(isRestored).toBe(true);
    }, { timeout: SpecWait.milliseconds });
  }

  public writeAsync(data: string): Promise<void> {
    return new Promise<void>(resolve => this.terminal.write(data, resolve));
  }

  /** The picture the terminal draws next, before the browser clears its canvas. */
  public readPictureAsync(): Promise<Picture> {
    return new Promise(resolve => {
      const drawn: { dispose(): void } = this.terminal.onRender(() => {
        drawn.dispose();
        const [gl] = this.contexts;
        if (Object.isUndefined(gl))
          throw new Error("The terminal drew no canvas.");
        const picture: Picture = new Picture(gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.readPixels(0, 0, picture.width, picture.height, gl.RGBA, gl.UNSIGNED_BYTE, picture.pixels);
        resolve(picture);
      });
      this.terminal.refresh(0, this.terminal.rows - 1);
    });
  }

  /** How solid the picture is in the middle of the given columns, row by row. */
  public async readAlphasAsync(rows: number, columns: readonly number[]): Promise<readonly (readonly number[])[]> {
    const picture: Picture = await this.readPictureAsync();
    const width: number = picture.width / this.terminal.cols;
    const height: number = picture.height / this.terminal.rows;
    return Array.from({ length: rows }, (_, row) => columns.map(t => picture.alphaAt(Math.floor((t + 0.5) * width), Math.floor((row + 0.4) * height))));
  }

  public showFocused(): void {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    this.renderer.show();
    this.terminal.focus();
  }

  public compose(type: string, data: string): void {
    this.terminal.textarea?.dispatchEvent(new CompositionEvent(type, { data, bubbles: true }));
  }

  public composeText(text: string): void {
    const { textarea } = this.terminal;
    if (Object.isUndefined(textarea))
      throw new Error("The terminal isn't open.");
    this.compose("compositionstart", "");
    textarea.value = text;
    this.compose("compositionupdate", text);
  }

  /** Hides the renderer first, as the pane does, so its context doesn't count among the page's for the next test. */
  public dispose(): void {
    try {
      this.renderer.hide();
    }
    finally {
      this.terminal.dispose();
      this.host.remove();
    }
  }
}

describe("RendererSwitch", () => {
  const harnesses: RendererHarness[] = [];

  function countLastingTimers(): number {
    vi.advanceTimersByTime(5_000);
    return vi.getTimerCount();
  }

  function createHarness(cursorBlink: boolean = false): RendererHarness {
    const harness: RendererHarness = new RendererHarness(cursorBlink);
    harnesses.push(harness);
    return harness;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    for (const harness of harnesses.splice(0))
      harness.dispose();
  });

  it("draws with WebGL while shown and gives the context back while hidden", () => {
    const harness: RendererHarness = createHarness();
    harness.open();

    harness.renderer.show();
    harness.renderer.show();
    const shownCanvases: number = harness.canvasCount;
    harness.renderer.hide();

    expect([harness.renderer.isWebgl, shownCanvases > 0, harness.canvasCount]).toEqual([false, true, 0]);
    harness.renderer.show();
    expect(harness.renderer.isWebgl).toBe(true);
  });

  it("has its text on the new canvas before the next frame", async () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    await harness.writeAsync("\u2588".repeat(10));

    harness.renderer.show();
    const [gl] = harness.contexts;
    const pixel: Uint8Array = new Uint8Array(4);
    gl?.readPixels(Math.round(gl.drawingBufferWidth / harness.terminal.cols * 5), gl.drawingBufferHeight - 6, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);

    expect(pixel[0]).toBeGreaterThan(200);
  });

  it("draws nothing for a terminal that isn't open yet", () => {
    const harness: RendererHarness = createHarness();

    expect(() => RendererSwitch.drawNow(harness.terminal)).not.toThrow();
    expect(harness.canvasCount).toBe(0);
  });

  it("goes on drawing with WebGL after its tab was left for as long as the window still shows it, however long that is", () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    harness.renderer.show();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    harness.renderer.leave();
    harness.renderer.leave();
    vi.advanceTimersByTime(60_000);
    const isKept: boolean = harness.renderer.isWebgl;
    harness.host.style.visibility = "hidden";
    vi.advanceTimersByTime(Resources.leavingMilliseconds);
    const isDrawing: boolean = harness.renderer.isWebgl;
    harness.renderer.leave();

    expect([isKept, isDrawing, countLastingTimers()]).toEqual([true, false, 0]);
  });

  it("gives WebGL up in the terminal that was left first when too many stay on the page, and in none that shows", () => {
    const shown: RendererHarness = createHarness();
    shown.open();
    shown.renderer.show();
    const left: readonly RendererHarness[] = Array.from({ length: Resources.maximumLeftRenderers + 1 }, () => createHarness());
    const isDrawing = (): readonly boolean[] => left.map(t => t.renderer.isWebgl);
    for (const harness of left) {
      harness.open();
      harness.renderer.show();
    }

    for (const harness of left.slice(0, -1))
      harness.renderer.leave();
    const before: readonly boolean[] = isDrawing();
    left.at(-1)?.renderer.leave();

    expect(before).toEqual(left.map(() => true));
    expect(isDrawing()).toEqual(left.map((_, index) => index > 0));
    expect(shown.renderer.isWebgl).toBe(true);
  });

  it("counts no terminal that went off the screen before its next look when one more is left", () => {
    const left: readonly RendererHarness[] = Array.from({ length: Resources.maximumLeftRenderers + 1 }, () => createHarness());
    for (const harness of left) {
      harness.open();
      harness.renderer.show();
    }
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (const harness of left.slice(0, -1))
      harness.renderer.leave();
    const concealed: RendererHarness | undefined = left.at(-2);
    concealed?.host.style.setProperty("visibility", "hidden");

    left.at(-1)?.renderer.leave();

    expect(left.map(t => t.renderer.isWebgl)).toEqual(left.map(t => t !== concealed));
    for (const { host } of left)
      host.style.visibility = "hidden";
    expect([countLastingTimers(), left.some(t => t.renderer.isWebgl)]).toEqual([0, false]);
  });

  it("gives WebGL up at once when the window is hidden after its tab was left", () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    harness.renderer.show();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hidden: MockInstance<() => boolean> = vi.spyOn(document, "hidden", "get").mockReturnValue(false);

    harness.renderer.leave();
    document.dispatchEvent(new Event("visibilitychange"));
    const isKept: boolean = harness.renderer.isWebgl;
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));

    expect([isKept, harness.renderer.isWebgl, countLastingTimers()]).toEqual([true, false, 0]);
  });

  it("keeps WebGL when the window is hidden after its tab was left and shown again", () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    harness.renderer.show();

    harness.renderer.leave();
    harness.renderer.show();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));

    expect(harness.renderer.isWebgl).toBe(true);
  });

  it("keeps WebGL when its tab is shown again before the window took it off the screen", () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    harness.renderer.show();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    harness.renderer.leave();
    harness.renderer.show();

    expect([harness.renderer.isWebgl, countLastingTimers()]).toEqual([true, 0]);
  });

  it("gives WebGL up at once when its tab is left in a hidden window", () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    harness.renderer.show();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);

    harness.renderer.leave();

    expect(harness.renderer.isWebgl).toBe(false);
  });

  it.each([false, true])("lets go of its WebGL context at once when it hides, without a word (focused: %s)", async isFocused => {
    const harness: RendererHarness = createHarness();
    harness.open();
    harness.renderer.show();
    if (isFocused)
      harness.terminal.focus();
    const contexts: readonly WebGL2RenderingContext[] = harness.contexts;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    harness.renderer.hide();

    expect(contexts.map(t => t.isContextLost())).toEqual([true]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(harness.logs).toEqual([]);
  });

  it("draws with WebGL again after more shows and hides than a window has contexts", () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    const contexts: WebGL2RenderingContext[] = [];

    for (let i: number = 0; i < 20; i++) {
      harness.renderer.hide();
      harness.renderer.show();
      contexts.push(...harness.contexts);
    }

    expect(contexts.map(t => t.isContextLost())).toEqual([...Array.from({ length: 19 }, () => true), false]);
  });

  it("leaves no canvas in a terminal that opens only after it was shown and hidden", () => {
    const harness: RendererHarness = createHarness();

    harness.renderer.show();
    harness.renderer.hide();
    harness.open();

    expect([harness.renderer.isWebgl, harness.canvasCount]).toEqual([false, 0]);
  });

  it("keeps its new WebGL renderer when the one before lost its context just before it hid", async () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    harness.renderer.show();
    const lost: Promise<void> = harness.contextLostAsync();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    harness.loseContext();
    await lost;
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0), { timeout: SpecWait.milliseconds });

    harness.renderer.hide();
    harness.renderer.show();
    await vi.advanceTimersByTimeAsync(5_000);

    expect([harness.renderer.isWebgl, harness.logs]).toEqual([true, []]);
  });

  it("leaves no blink timer once hidden with the focus, which it keeps", () => {
    const harness: RendererHarness = createHarness(true);
    harness.open();
    harness.showFocused();
    const shown: number = countLastingTimers();

    harness.renderer.hide();

    expect([shown > 0, countLastingTimers()]).toEqual([true, 0]);
    expect([document.activeElement === harness.terminal.textarea, harness.terminal.element?.classList.contains("focus")]).toEqual([true, true]);
  });

  it("leaves no blink timer once hidden after its terminal left the page with the focus", () => {
    const harness: RendererHarness = createHarness(true);
    harness.open();
    harness.showFocused();
    const shown: number = countLastingTimers();

    harness.host.remove();
    harness.renderer.hide();

    expect([shown > 0, countLastingTimers()]).toEqual([true, 0]);
    expect(harness.terminal.element?.classList.contains("focus")).toBe(false);
  });

  it("leaves no blink timer once hidden with the focus when only the shell asked for a blinking cursor", async () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    await harness.writeAsync("\x1b[5 q");
    harness.showFocused();
    const shown: number = countLastingTimers();

    harness.renderer.hide();

    expect([shown > 0, countLastingTimers()]).toEqual([true, 0]);
  });

  it.each([[true, false], [true, true], [false, false]])("sends the shell no focus report once hidden (focused: %s, without input: %s)", async (isFocused, isStdinDisabled) => {
    const harness: RendererHarness = createHarness(true);
    harness.open();
    await harness.writeAsync("\x1b[?1004h");
    harness.renderer.show();
    harness.terminal.focus();
    if (!isFocused)
      harness.terminal.blur();
    harness.terminal.options.disableStdin = isStdinDisabled;
    const sent: string[] = [];
    harness.terminal.onData(t => sent.push(t));

    harness.renderer.hide();

    expect(sent).toEqual([]);
    expect(harness.terminal.options.disableStdin).toBe(isStdinDisabled);
    expect(harness.terminal.element?.classList.contains("focus")).toBe(isFocused);
  });

  it("leaves its terminal without the focus once hidden after the window lost it", () => {
    const harness: RendererHarness = createHarness(true);
    harness.open();
    harness.renderer.show();
    harness.terminal.focus();
    harness.terminal.textarea?.dispatchEvent(new FocusEvent("blur"));

    harness.renderer.hide();

    expect(document.activeElement === harness.terminal.textarea).toBe(true);
    expect(harness.terminal.element?.classList.contains("focus")).toBe(false);
  });

  it("leaves the focus where it went meanwhile once hidden", () => {
    const harness: RendererHarness = createHarness(true);
    harness.open();
    harness.renderer.show();
    harness.terminal.focus();
    const field: HTMLInputElement = document.createElement("input");
    harness.host.append(field);
    harness.terminal.textarea?.addEventListener("blur", () => field.focus(), { once: true });

    harness.renderer.hide();

    expect(document.activeElement === field).toBe(true);
    expect(harness.terminal.element?.classList.contains("focus")).toBe(false);
  });

  it.each([true, false])("puts its terminal's input and focus back when the renderer's disposal fails (without input: %s)", isStdinDisabled => {
    const dispose: WebglAddon["dispose"] = WebglAddon.prototype.dispose;
    vi.spyOn(WebglAddon.prototype, "dispose").mockImplementationOnce(function (this: WebglAddon): void {
      dispose.call(this);
      throw new Error("Not disposed");
    });
    const harness: RendererHarness = createHarness(true);
    harness.open();
    harness.renderer.show();
    harness.terminal.focus();
    harness.terminal.options.disableStdin = isStdinDisabled;
    const contexts: readonly WebGL2RenderingContext[] = harness.contexts;

    expect(() => harness.renderer.hide()).toThrow("Not disposed");

    expect(contexts.map(t => t.isContextLost())).toEqual([true]);
    expect(harness.terminal.options.disableStdin).toBe(isStdinDisabled);
    expect(harness.terminal.element?.classList.contains("focus")).toBe(true);
  });

  it.each(["while it is composed", "right after it was composed"])("sends the shell text once that is hidden %s", moment => {
    const harness: RendererHarness = createHarness(true);
    harness.open();
    harness.showFocused();
    const sent: string[] = [];
    harness.terminal.onData(t => sent.push(t));
    harness.composeText("に");
    vi.advanceTimersByTime(1);

    if (moment === "while it is composed")
      harness.renderer.hide();
    harness.compose("compositionend", "に");
    harness.renderer.hide();
    vi.advanceTimersByTime(1);

    expect(sent).toEqual(["に"]);
    expect(harness.renderer.isWebgl).toBe(false);
  });

  it.each([[0, false], [0.5, false], [1, false], [0, true]])(
    "paints cells only where a program gave them a background, whatever else they have (background alpha: %s, after its context came back: %s)",
    async (alpha, isRestored) => {
      const harness: RendererHarness = createHarness();
      harness.terminal.options.allowTransparency = true;
      harness.terminal.options.theme = { background: `rgba(31, 31, 31, ${alpha})`, foreground: "#cccccc" };
      harness.open();
      harness.renderer.show();
      if (isRestored)
        await harness.restoreContextAsync();
      const attributes: readonly string[] = ["", "2", "3", "4:3", "53", "2;3;4", "44", "2;44", "7", "2;7"];
      const rows: readonly string[] = [`${LINK_START}  \u2588\u2588 ${LINK_END}`, ...attributes.map(t => `\x1b[${t}m  \u2588\u2588 \x1b[0m`)];

      await harness.writeAsync(rows.join("\r\n"));

      const alphas: readonly (readonly number[])[] = await harness.readAlphasAsync(rows.length, [1, 3]);
      const plain: number = alphas[1]?.[0] ?? -1;
      expect(Math.abs(plain - 255 * alpha)).toBeLessThanOrEqual(1);
      expect(alphas.map(t => t[0])).toEqual([plain, plain, plain, plain, plain, plain, plain, 255, 255, 255, 255]);
      // A half-clear letter leaves a solid background solid.
      expect(alphas.slice(7).map(t => t[1])).toEqual([255, 255, 255, 255]);
      expect([harness.renderer.isWebgl, harness.logs]).toEqual([true, []]);
    });

  it.each([
    ["dark", "#1f1f1f", "#cccccc", "from the start"],
    ["light", "#ffffff", "#3b3b3b", "from the start"],
    ["half-clear", "rgba(31, 31, 31, 0.5)", "#cccccc", "from the start"],
    ["half-clear", "rgba(31, 31, 31, 0.5)", "#cccccc", "after it was see-through"],
    ["half-clear", "rgba(31, 31, 31, 0.5)", "#cccccc", "after its context came back"]
  ])("draws as the addon does on its own, to the pixel, in a window that isn't see-through (%s background, %s and %s, %s)", async (_, background, foreground, moment) => {
    const apply: MockInstance<typeof ClearCells.apply> = vi.spyOn(ClearCells, "apply");
    const pictures: Picture[] = [];
    for (const isAlone of [true, false]) {
      if (isAlone)
        apply.mockImplementationOnce(() => undefined);
      const harness: RendererHarness = createHarness();
      const isCleared: boolean = !isAlone && moment === "after it was see-through";
      harness.terminal.options.allowTransparency = isCleared;
      harness.terminal.options.theme = { background: isCleared ? "rgba(31, 31, 31, 0)" : background, foreground };
      harness.open();
      harness.renderer.show();
      await harness.writeAsync([`${LINK_START}Link \u2588${LINK_END}`, ...["", "1", "2", "3", "4:3", "9", "53", "2;3;4", "31", "44", "2;44", "7", "2;7", "38;2;200;200;200", "48;2;9;99;199"]
        .map(t => `\x1b[${t}mText \u2592\u2588\u251c \u00e9\x1b[0m`)].join("\r\n"));
      if (isCleared) {
        await harness.readPictureAsync();
        harness.terminal.options.allowTransparency = false;
        harness.terminal.options.theme = { background, foreground };
      }
      if (!isAlone && moment === "after its context came back")
        await harness.restoreContextAsync();
      pictures.push(await harness.readPictureAsync());
    }

    const [alone, own] = pictures;
    expect(apply).toHaveBeenCalledTimes(2);
    expect(new Set(alone?.pixels).size).toBeGreaterThan(8);
    expect([own?.width, own?.height, own?.pixels.findIndex((t, index) => t !== alone?.pixels[index])]).toEqual([alone?.width, alone?.height, -1]);
  });

  it("keeps the DOM renderer and says why when the addon lacks the parts a see-through terminal needs", () => {
    const activate: WebglAddon["activate"] = WebglAddon.prototype.activate;
    vi.spyOn(WebglAddon.prototype, "activate").mockImplementationOnce(function (this: WebglAddon, terminal: Terminal): void {
      activate.call(this, terminal);
      Reflect.set(this, "_renderer", {});
    });
    const harness: RendererHarness = createHarness();
    harness.open();

    harness.renderer.show();

    expect([harness.renderer.isWebgl, harness.canvasCount]).toEqual([false, 0]);
    expect(harness.logs).toHaveLength(1);
    expect(harness.logs[0]).toMatch(/^The terminal draws with the DOM renderer, since WebGL failed: /u);
  });

  it("keeps the DOM renderer and says why when WebGL can't load", () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    const getContext: HTMLCanvasElement["getContext"] = HTMLCanvasElement.prototype.getContext;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: unknown): RenderingContext | null {
        return kind === "webgl2" ? null : getContext.call(this, kind, options);
      });

    harness.renderer.show();
    harness.renderer.show();

    expect(harness.renderer.isWebgl).toBe(false);
    expect(harness.logs).toHaveLength(1);
    expect(harness.logs[0]).toMatch(/^The terminal draws with the DOM renderer, since WebGL failed: /u);
  });

  it("falls back to the DOM renderer when the WebGL context is lost, and draws with WebGL again when it is shown again", async () => {
    const harness: RendererHarness = createHarness();
    harness.open();
    harness.renderer.show();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const lost: Promise<void> = harness.contextLostAsync();

    harness.loseContext();
    await lost;
    await vi.runOnlyPendingTimersAsync();

    expect(harness.logs).toEqual([Resources.contextLost]);
    expect([harness.renderer.isWebgl, harness.canvasCount]).toEqual([false, 0]);
    harness.renderer.hide();
    harness.renderer.show();
    expect([harness.renderer.isWebgl, harness.canvasCount > 0]).toEqual([true, true]);
  });
});
