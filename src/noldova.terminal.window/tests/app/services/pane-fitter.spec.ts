/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalSize } from "@noldova/terminal.protocol";
import { FitAddon, type ITerminalDimensions } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type IMarker } from "@xterm/xterm";
import { afterEach, describe, expect, it, type MockInstance, vi } from "vitest";

import { PaneFitter } from "../../../src/app/services/pane-fitter.ts";
import { PaneHost } from "../../fixtures/pane-host.fixture.ts";

class FitHarness {
  public readonly host: HTMLElement = document.createElement("div");
  public readonly terminal: Terminal = new Terminal({ cols: 80, rows: 24, fontFamily: "monospace", fontSize: 16 });
  public readonly fit: FitAddon = new FitAddon();
  public readonly sent: string[] = [];
  public readonly fitter: PaneFitter;

  private static readonly created: FitHarness[] = [];

  private readonly height: string;
  private readonly frames: Map<number, FrameRequestCallback> = new Map<number, FrameRequestCallback>();
  private lastFrame: number = 0;
  private contexts: readonly WebGL2RenderingContext[] = [];

  public constructor(isSizing: () => boolean = () => true, fixedRows: () => number | null = () => null, isShown: () => boolean = () => true,
    height: string = "20rem") {
    this.height = height;
    this.hide(false);
    document.body.append(this.host);
    this.terminal.loadAddon(this.fit);
    const cancel: (frame: number) => void = window.cancelAnimationFrame.bind(window);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
      this.lastFrame -= 1;
      this.frames.set(this.lastFrame, callback);
      return this.lastFrame;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(frame => {
      if (!this.frames.delete(frame))
        cancel(frame);
    });
    // Opening asks for the first frame, which has to be one that runFrame runs.
    this.terminal.open(this.host);
    this.fitter = new PaneFitter(this.terminal, this.fit, (size: TerminalSize) => this.sent.push(`${size.columns}x${size.rows}`), isSizing, fixedRows,
      isShown);
  }

  public static create(isSizing?: () => boolean, fixedRows?: () => number | null, isShown?: () => boolean, height?: string): FitHarness {
    const harness: FitHarness = new FitHarness(isSizing, fixedRows, isShown, height);
    FitHarness.created.push(harness);
    return harness;
  }

  public static disposeAll(): void {
    const harnesses: readonly FitHarness[] = FitHarness.created.splice(0);
    try {
      for (const harness of harnesses)
        harness.dispose();
    }
    finally {
      // The addon leaves its context to the garbage collection, and until then it counts among the ones the page can have.
      for (const context of harnesses.flatMap(t => t.contexts))
        context.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }

  public get size(): string {
    return `${this.terminal.cols}x${this.terminal.rows}`;
  }

  /** How bright the middle of the first row's fifth cell is on the canvas right now, before the browser clears it. */
  public get brightness(): number {
    const canvas: HTMLCanvasElement = PaneHost.find(this.host, ".xterm-screen canvas:not(.xterm-link-layer)", HTMLCanvasElement);
    const gl: WebGL2RenderingContext | null = canvas.getContext("webgl2");
    const pixel: Uint8Array = new Uint8Array(4);
    gl?.readPixels(Math.round(canvas.width / this.terminal.cols * 5), canvas.height - 6, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[0] ?? 0;
  }

  public drawWithWebgl(): void {
    this.terminal.loadAddon(new WebglAddon(true));
    this.contexts = [...this.host.querySelectorAll("canvas")].map(t => t.getContext("webgl2")).filter(t => !Object.isNull(t));
  }

  public writeAsync(data: string): Promise<void> {
    return new Promise<void>(resolve => this.terminal.write(data, resolve));
  }

  public proposed(): ITerminalDimensions {
    const proposed: ITerminalDimensions | undefined = this.fit.proposeDimensions();
    if (Object.isUndefined(proposed))
      throw new Error("The fit proposed no size for the sized host.");
    return proposed;
  }

  public proposals(): MockInstance<FitAddon["proposeDimensions"]> {
    return vi.spyOn(this.fit, "proposeDimensions");
  }

  public hide(isHidden: boolean): void {
    this.host.style.display = isHidden ? "none" : String.empty;
    this.host.style.width = isHidden ? String.empty : "40rem";
    this.host.style.height = isHidden ? String.empty : this.height;
  }

  /** Takes the terminal out of view, and waits until xterm has heard of it: the browser tells its observers in any order, so a second one is asked after the first. */
  public async leaveViewAsync(): Promise<void> {
    this.hide(true);
    for (let time: number = 1; time <= 2; time++)
      await new Promise<void>(resolve => {
        const observer: IntersectionObserver = new IntersectionObserver(entries => {
          if (entries.at(-1)?.isIntersecting !== false)
            return;
          observer.disconnect();
          resolve();
        });
        observer.observe(this.host);
      });
  }

  public runFrame(): void {
    const callbacks: FrameRequestCallback[] = [...this.frames.values()];
    this.frames.clear();
    for (const callback of callbacks)
      callback(performance.now());
  }

  public dispose(): void {
    this.fitter.dispose();
    this.terminal.dispose();
    this.host.remove();
  }
}

describe("PaneFitter", () => {
  afterEach(() => {
    FitHarness.disposeAll();
    vi.restoreAllMocks();
  });

  it("waits with a new size until nothing holds it, then fits at once, and leaves the size alone when nobody asked", () => {
    const harness: FitHarness = FitHarness.create();
    const first: () => void = harness.fitter.hold();
    const second: () => void = harness.fitter.hold();
    harness.fitter.request();
    harness.runFrame();
    first();
    first();
    const held: readonly unknown[] = [harness.size, harness.sent.length];

    second();
    const { cols, rows } = harness.proposed();
    const lost: () => void = harness.fitter.hold();
    harness.fitter.releaseAll();
    lost();

    expect(held).toEqual(["80x24", 0]);
    expect([harness.size, harness.sent]).toEqual([`${cols}x${rows}`, [`${cols}x${rows}`]]);
  });

  it("takes another pane's size at once, and after the hold while something holds it", () => {
    const harness: FitHarness = FitHarness.create(() => false);
    harness.fitter.follow(new TerminalSize(60, 10));
    const before: string = harness.size;
    const release: () => void = harness.fitter.hold();
    harness.fitter.follow(new TerminalSize(50, 12));
    const held: string = harness.size;
    release();

    expect([before, held, harness.size, harness.sent]).toEqual(["60x10", "60x10", "50x12", []]);
  });

  it("keeps the markers on their lines when a narrower size cuts rows from the top", async () => {
    const harness: FitHarness = FitHarness.create(() => false);
    harness.terminal.options.scrollback = 100;
    await new Promise<void>(resolve => harness.terminal.write(`${`${"long ".repeat(15)}\r\n`.repeat(200)}marked`, resolve));
    const marker: IMarker = harness.terminal.registerMarker(0);

    harness.fitter.follow(new TerminalSize(30, 24));

    expect([harness.terminal.buffer.active.getLine(marker.line)?.translateToString(true), harness.terminal.buffer.active.length, harness.terminal.options.scrollback])
      .toEqual(["marked", 124, 100]);
  });

  it("resizes the terminal to its box and reports the size once a frame, however often it is asked", () => {
    const harness: FitHarness = FitHarness.create();
    const { cols, rows } = harness.proposed();
    const proposals: MockInstance<FitAddon["proposeDimensions"]> = harness.proposals();

    harness.fitter.request();
    harness.fitter.request();
    harness.runFrame();

    expect([proposals.mock.calls.length, harness.size]).toEqual([1, `${cols}x${rows}`]);
    expect(harness.sent).toEqual([`${cols}x${rows}`]);
    expect(harness.size).not.toBe("80x24");
  });

  it("has the terminal's text on the resized canvas before the next frame", async () => {
    const harness: FitHarness = FitHarness.create();
    harness.drawWithWebgl();
    await harness.writeAsync("\u2588".repeat(10));

    harness.fitter.request();
    harness.runFrame();

    expect(harness.size).not.toBe("80x24");
    expect(harness.brightness).toBeGreaterThan(200);
  });

  it.each([["at once", false], ["once nothing holds its size any more", true]] as const)(
    "has the terminal's text on the canvas before the next frame when it takes another pane's size %s", async (_name, isHeld) => {
      const harness: FitHarness = FitHarness.create(() => false);
      harness.drawWithWebgl();
      await harness.writeAsync("\u2588".repeat(10));
      const release: () => void = isHeld ? harness.fitter.hold() : () => undefined;

      harness.fitter.follow(new TerminalSize(60, 10));
      release();

      expect(harness.size).toBe("60x10");
      expect(harness.brightness).toBeGreaterThan(200);
    });

  it("has the terminal's text on the canvas before the next frame when it gets another size as it comes into view", async () => {
    const harness: FitHarness = FitHarness.create();
    harness.drawWithWebgl();
    await harness.writeAsync("\u2588".repeat(10));
    const canvas: HTMLCanvasElement = PaneHost.find(harness.host, ".xterm-screen canvas:not(.xterm-link-layer)", HTMLCanvasElement);
    const cell: number = canvas.width / harness.terminal.cols;
    await harness.leaveViewAsync();

    harness.hide(false);
    harness.fitter.request();
    harness.runFrame();

    expect(harness.size).not.toBe("80x24");
    expect(canvas.width / harness.terminal.cols).toBeCloseTo(cell, 0);
    expect(harness.brightness).toBeGreaterThan(200);
  });

  it("shows no half a picture at a new size while a program holds its picture back, and the whole one once the program is done", async () => {
    const harness: FitHarness = FitHarness.create(() => false);
    harness.drawWithWebgl();
    await harness.writeAsync("\u001b[?2026h" + "\u2588".repeat(10));

    harness.fitter.follow(new TerminalSize(60, 10));
    harness.runFrame();
    const held: number = harness.brightness;
    await harness.writeAsync("\u001b[?2026l");
    harness.runFrame();

    expect(held).toBe(0);
    expect(harness.brightness).toBeGreaterThan(200);
  });

  it("reports the first fit's size though the terminal has it, so the runtime knows a pane sized the shell, and nothing for a later fit that changes nothing", () => {
    const harness: FitHarness = FitHarness.create();
    const { cols, rows } = harness.proposed();
    harness.terminal.resize(cols, rows);

    harness.fitter.request();
    harness.runFrame();
    harness.fitter.request();
    harness.runFrame();

    expect([harness.sent, harness.size]).toEqual([[`${cols}x${rows}`], `${cols}x${rows}`]);
  });

  it("keeps the terminal's size for no proposal, as for a terminal out of its host", () => {
    const harness: FitHarness = FitHarness.create();
    harness.terminal.element?.remove();

    harness.fitter.request();
    harness.runFrame();

    expect([harness.size, harness.sent.length]).toEqual(["80x24", 0]);
  });

  it("keeps the terminal's size for columns that are not a number, as for a pane with no box", () => {
    const harness: FitHarness = FitHarness.create();
    harness.hide(true);

    harness.fitter.request();
    harness.runFrame();

    expect([harness.size, harness.sent.length]).toEqual(["80x24", 0]);
  });

  it("keeps the terminal's size for rows that are not a number", () => {
    const harness: FitHarness = FitHarness.create();
    harness.proposals().mockReturnValue({ cols: 80, rows: Number.NaN });

    harness.fitter.request();
    harness.runFrame();

    expect([harness.size, harness.sent.length]).toEqual(["80x24", 0]);
  });

  it("reports the terminal's own size once for a pane that isn't shown and can't fit, so its shell starts there, and the fit's once it shows", () => {
    let isShown: boolean = false;
    const harness: FitHarness = FitHarness.create(undefined, undefined, () => isShown);
    const { cols, rows } = harness.proposed();
    harness.hide(true);

    harness.fitter.request();
    harness.runFrame();
    harness.fitter.request();
    harness.runFrame();
    const hidden: string[] = [...harness.sent];
    isShown = true;
    harness.hide(false);
    harness.fitter.request();
    harness.runFrame();

    expect([hidden, harness.sent, harness.size]).toEqual([["80x24"], ["80x24", `${cols}x${rows}`], `${cols}x${rows}`]);
  });

  it("reports nothing for a pane that isn't shown once it has reported a fit", () => {
    let isShown: boolean = true;
    const harness: FitHarness = FitHarness.create(undefined, undefined, () => isShown);
    const { cols, rows } = harness.proposed();

    harness.fitter.request();
    harness.runFrame();
    isShown = false;
    harness.hide(true);
    harness.fitter.request();
    harness.runFrame();

    expect([harness.sent, harness.size]).toEqual([[`${cols}x${rows}`], `${cols}x${rows}`]);
  });

  it("reports the next fit's size though it changes nothing once asked to report again, as a pane does when it attaches", () => {
    let isShown: boolean = false;
    const harness: FitHarness = FitHarness.create(undefined, undefined, () => isShown);
    const { cols, rows } = harness.proposed();
    harness.hide(true);

    harness.fitter.request();
    harness.runFrame();
    harness.fitter.requestReport();
    harness.runFrame();
    isShown = true;
    harness.hide(false);
    harness.terminal.resize(cols, rows);
    harness.fitter.requestReport();
    harness.runFrame();
    harness.fitter.request();
    harness.runFrame();

    expect(harness.sent).toEqual(["80x24", "80x24", `${cols}x${rows}`]);
  });

  it("starts a shown pane too small for one row at the smallest size, and resizes it as the pane grows", () => {
    const harness: FitHarness = FitHarness.create();
    const { cols, rows } = harness.proposed();
    harness.proposals().mockReturnValueOnce({ cols: 0, rows: 0 }).mockReturnValueOnce({ cols: 80, rows: 0 });

    harness.fitter.request();
    harness.runFrame();
    harness.fitter.request();
    harness.runFrame();
    harness.fitter.request();
    harness.runFrame();

    expect([harness.sent, harness.size]).toEqual([["1x1", "80x1", `${cols}x${rows}`], `${cols}x${rows}`]);
  });

  it("caps the size at the protocol's largest", () => {
    const harness: FitHarness = FitHarness.create();
    harness.proposals().mockReturnValue({ cols: 5_000, rows: 2_000 });

    harness.fitter.request();
    harness.runFrame();

    expect(harness.sent).toEqual(["1000x1000"]);
  });

  it("fits nothing while another pane sizes the session's shell, and fits once it sizes it", () => {
    let isSizing: boolean = false;
    const harness: FitHarness = FitHarness.create(() => isSizing);
    const { cols, rows } = harness.proposed();
    const proposals: MockInstance<FitAddon["proposeDimensions"]> = harness.proposals();

    harness.fitter.request();
    harness.runFrame();
    const following: (number | string | string[])[] = [proposals.mock.calls.length, harness.size, [...harness.sent]];
    isSizing = true;
    harness.fitter.request();
    harness.runFrame();

    expect(following).toEqual([0, "80x24", []]);
    expect([harness.size, harness.sent]).toEqual([`${cols}x${rows}`, [`${cols}x${rows}`]]);
  });

  it("fits only the columns of a pane with fixed rows, even when its box holds fewer rows", () => {
    const harness: FitHarness = FitHarness.create(undefined, () => 15, undefined, "2rem");
    const { cols, rows } = harness.proposed();

    harness.fitter.request();
    harness.runFrame();

    expect(rows).toBeLessThan(15);
    expect(harness.sent).toEqual([`${cols}x15`]);
  });

  it("cancels a pending fit when disposed, and disposing twice is harmless", () => {
    const harness: FitHarness = FitHarness.create();
    const proposals: MockInstance<FitAddon["proposeDimensions"]> = harness.proposals();

    harness.fitter.request();
    harness.fitter.dispose();
    harness.fitter.dispose();
    harness.runFrame();

    expect(proposals.mock.calls.length).toBe(0);
  });
});
