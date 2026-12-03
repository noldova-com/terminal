/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Terminal } from "@xterm/xterm";
import type { IDisposable } from "@xterm/xterm";
import type { MockInstance } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PaneScrollbar } from "../../../src/app/services/pane-scrollbar.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

describe("PaneScrollbar", () => {
  let host: HTMLElement;
  let bar: HTMLElement;
  let terminal: Terminal;
  let scrollbar: PaneScrollbar;

  const writeAsync = (data: string): Promise<void> => new Promise<void>(resolve => terminal.write(data, resolve));
  const scrolledAsync = (): Promise<unknown> => new Promise<unknown>(resolve => bar.addEventListener("scroll", resolve, { once: true }));
  const rangeOf = (): number => bar.scrollHeight;
  const settledAsync = (): Promise<void> => vi.waitFor(() => {
    const row: number = bar.clientHeight / terminal.rows;
    expect([Math.abs(rangeOf() - row * terminal.buffer.active.length) < 1, Math.round(bar.scrollTop / row)]).toEqual([true, terminal.buffer.active.viewportY]);
  }, { timeout: SpecWait.milliseconds });
  const linesAsync = async (count: number): Promise<void> => {
    await writeAsync(Array.from({ length: count }, (_, i) => `line ${i}`).join("\r\n"));
    await settledAsync();
  };

  beforeEach(() => {
    host = document.body.appendChild(document.createElement("div"));
    bar = host.appendChild(document.createElement("div"));
    bar.tabIndex = -1;
    bar.style.cssText = "block-size: 200px; inline-size: 12px; overflow-x: hidden; overflow-y: auto";
    const screen: HTMLElement = host.appendChild(document.createElement("div"));
    terminal = new Terminal({ cols: 20, rows: 5, fontSize: 16, fontFamily: "monospace" });
    terminal.open(screen);
    scrollbar = new PaneScrollbar(terminal, bar);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    scrollbar.dispose();
    terminal.dispose();
    host.remove();
  });

  it("holds one row of its own height for each of the buffer's lines, and shows the last rows after output", async () => {
    await linesAsync(20);

    expect([terminal.buffer.active.length, terminal.buffer.active.baseY]).toEqual([20, 15]);
    expect([rangeOf(), bar.scrollTop, bar.childElementCount]).toEqual([20 * 40, 15 * 40, 1]);
  });

  it("follows the terminal to the row it scrolls to", async () => {
    await linesAsync(20);

    terminal.scrollToLine(3);
    await settledAsync();

    expect(bar.scrollTop).toBe(3 * 40);
  });

  it("scrolls the terminal to the row its position is nearest, and stays where the terminal's row already is", async () => {
    await linesAsync(20);
    const scrolled: Promise<unknown> = scrolledAsync();

    bar.scrollTop = 81;
    await scrolled;
    const moved: number = terminal.buffer.active.viewportY;
    const again: Promise<unknown> = scrolledAsync();
    bar.scrollTop = 90;
    await again;

    expect([moved, terminal.buffer.active.viewportY, bar.scrollTop]).toEqual([2, 2, 90]);
  });

  it("takes the rows' new height after a resize, and a range of one screen on the alternate screen", async () => {
    await linesAsync(20);

    terminal.resize(20, 10);
    await settledAsync();
    const resizedRange: number = rangeOf();
    const resizedTop: number = bar.scrollTop;
    await writeAsync("\u001b[?1049h");
    await settledAsync();

    expect([resizedRange, resizedTop]).toEqual([terminal.buffer.normal.length * 20, terminal.buffer.normal.baseY * 20]);
    expect([rangeOf(), bar.scrollTop]).toEqual([200, 0]);
  });

  it("takes its box's new height when asked to sync", async () => {
    await linesAsync(20);

    bar.style.blockSize = "100px";
    scrollbar.sync();

    expect([rangeOf(), bar.scrollTop]).toEqual([20 * 20, 15 * 20]);
  });

  it("keeps the terminal's row when its box shrinks after the rows drop, taking the scroll that follows for its own", async () => {
    await linesAsync(20);
    terminal.resize(20, 2);
    const before: number = terminal.buffer.active.viewportY;

    bar.style.blockSize = "50px";
    bar.dispatchEvent(new Event("scroll"));

    expect([before, terminal.buffer.active.viewportY, rangeOf(), bar.scrollTop]).toEqual([18, 18, 20 * 25, 18 * 25]);
  });

  it("scrolls the terminal from the bar when its rows are a fraction of a pixel tall", async () => {
    await linesAsync(20);
    const rendered: Promise<void> = new Promise<void>(resolve => {
      const subscription: IDisposable = terminal.onRender(() => {
        subscription.dispose();
        resolve();
      });
    });
    terminal.resize(20, 3);
    await rendered;
    await settledAsync();
    const scrolled: Promise<unknown> = scrolledAsync();

    bar.scrollTop = 4 * 200 / 3;
    await scrolled;

    expect(terminal.buffer.active.viewportY).toBe(4);
    expect(bar.scrollTop).toBeCloseTo(4 * 200 / 3, 0);
  });

  it("leaves the terminal where it is while it has no height, as in a hidden pane", async () => {
    await linesAsync(20);
    bar.style.display = "none";

    scrollbar.sync();
    bar.dispatchEvent(new Event("scroll"));

    expect([bar.querySelector<HTMLElement>("div")?.style.height, terminal.buffer.active.viewportY]).toEqual(["0px", 15]);
  });

  it("takes the scroll its own move makes for its own, leaving the terminal where it has gone since", async () => {
    await linesAsync(20);
    terminal.scrollToLine(3);
    const scrolled: Promise<unknown> = scrolledAsync();

    scrollbar.sync();
    terminal.scrollToLine(10);
    await scrolled;
    await settledAsync();

    expect([terminal.buffer.active.viewportY, bar.scrollTop]).toEqual([10, 10 * 40]);
  });

  it("follows a move of the bar whose scroll event hasn't come yet when its waiting sync runs, rather than moving the bar back", async () => {
    await linesAsync(20);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => frames.push(callback));
    await writeAsync("x");

    bar.scrollTop = 4 * 40;
    for (const frame of frames.splice(0))
      frame(performance.now());

    expect([terminal.buffer.active.viewportY, bar.scrollTop]).toEqual([4, 4 * 40]);
  });

  it("measures its box once in the frame after output streams in, and once for the scroll it makes, not once for each line", async () => {
    const shown: Promise<unknown> = scrolledAsync();
    await linesAsync(20);
    await shown;
    const height: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
    let reads: number = 0;
    Object.defineProperty(bar, "clientHeight", { configurable: true, get: (): number => {
      reads++;
      return Number(height?.get?.call(bar));
    } });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => frames.push(callback));
    await Promise.all(Array.from({ length: 50 }, (_, i) => writeAsync(`more ${i}\r\n`)));
    const scrolled: Promise<unknown> = scrolledAsync();

    for (const frame of frames.splice(0))
      frame(performance.now());
    await scrolled;

    expect([reads, rangeOf(), bar.scrollTop]).toEqual([2, 70 * 40, 65 * 40]);
  });

  it("drops the measure it has waiting when it's disposed", async () => {
    await linesAsync(20);
    const cancel: MockInstance<typeof cancelAnimationFrame> = vi.spyOn(window, "cancelAnimationFrame");
    await writeAsync("more\r\n");

    scrollbar.dispose();

    expect([cancel.mock.calls.length, rangeOf()]).toEqual([1, 20 * 40]);
  });

  it("gives a focus it gets back to the terminal", () => {
    bar.focus();

    expect(document.activeElement).toBe(terminal.textarea);
  });

  it("follows nothing and moves nothing once disposed", async () => {
    await linesAsync(20);
    scrollbar.dispose();

    terminal.scrollToLine(0);
    bar.dispatchEvent(new Event("scroll"));
    bar.focus();

    expect([bar.scrollTop, terminal.buffer.active.viewportY, document.activeElement]).toEqual([15 * 40, 0, bar]);
  });
});
