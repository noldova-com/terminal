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
import { afterEach, describe, expect, it, vi } from "vitest";

import { RendererSwitch } from "../../../src/app/services/renderer-switch.ts";
import { Resources } from "../../../src/resources.ts";
import { SpecWait } from "../../../tests/fixtures/spec-wait.fixture.ts";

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

  public writeAsync(data: string): Promise<void> {
    return new Promise<void>(resolve => this.terminal.write(data, resolve));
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
