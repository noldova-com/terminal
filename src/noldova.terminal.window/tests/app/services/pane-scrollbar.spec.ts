/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IDisposable, Terminal } from "@xterm/xterm";
import type { MockInstance } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PaneScrollbar } from "../../../src/app/services/pane-scrollbar.ts";
import { ScrollbarHost } from "../../fixtures/scrollbar-host.fixture.ts";

describe("PaneScrollbar", () => {
  let fixture: ScrollbarHost;
  let bar: HTMLElement;
  let terminal: Terminal;
  let scrollbar: PaneScrollbar;

  beforeEach(() => {
    fixture = new ScrollbarHost();
    ({ bar, terminal, scrollbar } = fixture);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fixture.dispose();
  });

  it("holds one row of its own height for each of the buffer's lines, and shows the last rows after output", async () => {
    await fixture.linesAsync(20);

    expect([terminal.buffer.active.length, terminal.buffer.active.baseY]).toEqual([20, 15]);
    expect([fixture.rangeOf(), bar.scrollTop, bar.childElementCount]).toEqual([20 * 40, 15 * 40, 1]);
  });

  it("follows the terminal to the row it scrolls to", async () => {
    await fixture.linesAsync(20);

    terminal.scrollToLine(3);
    await fixture.settledAsync();

    expect(bar.scrollTop).toBe(3 * 40);
  });

  it("scrolls the terminal to the row its position is nearest, and stays where the terminal's row already is", async () => {
    await fixture.linesAsync(20);
    const scrolled: Promise<unknown> = fixture.scrolledAsync();

    bar.scrollTop = 81;
    await scrolled;
    const moved: number = terminal.buffer.active.viewportY;
    const again: Promise<unknown> = fixture.scrolledAsync();
    bar.scrollTop = 90;
    await again;

    expect([moved, terminal.buffer.active.viewportY, bar.scrollTop]).toEqual([2, 2, 90]);
  });

  it("takes the rows' new height after a resize, and a range of one screen on the alternate screen", async () => {
    await fixture.linesAsync(20);

    terminal.resize(20, 10);
    await fixture.settledAsync();
    const resizedRange: number = fixture.rangeOf();
    const resizedTop: number = bar.scrollTop;
    await fixture.writeAsync("\u001b[?1049h");
    await fixture.settledAsync();

    expect([resizedRange, resizedTop]).toEqual([terminal.buffer.normal.length * 20, terminal.buffer.normal.baseY * 20]);
    expect([fixture.rangeOf(), bar.scrollTop]).toEqual([200, 0]);
  });

  it("takes its box's new height when asked to sync", async () => {
    await fixture.linesAsync(20);

    bar.style.blockSize = "100px";
    scrollbar.sync();

    expect([fixture.rangeOf(), bar.scrollTop]).toEqual([20 * 20, 15 * 20]);
  });

  it("keeps the terminal's row when its box shrinks after the rows drop, taking the scroll that follows for its own", async () => {
    await fixture.linesAsync(20);
    terminal.resize(20, 2);
    const before: number = terminal.buffer.active.viewportY;

    bar.style.blockSize = "50px";
    bar.dispatchEvent(new Event("scroll"));

    expect([before, terminal.buffer.active.viewportY, fixture.rangeOf(), bar.scrollTop]).toEqual([18, 18, 20 * 25, 18 * 25]);
  });

  it("scrolls the terminal from the bar when its rows are a fraction of a pixel tall", async () => {
    await fixture.linesAsync(20);
    const rendered: Promise<void> = new Promise<void>(resolve => {
      const subscription: IDisposable = terminal.onRender(() => {
        subscription.dispose();
        resolve();
      });
    });
    terminal.resize(20, 3);
    await rendered;
    await fixture.settledAsync();
    const scrolled: Promise<unknown> = fixture.scrolledAsync();

    bar.scrollTop = 4 * 200 / 3;
    await scrolled;

    expect(terminal.buffer.active.viewportY).toBe(4);
    expect(bar.scrollTop).toBeCloseTo(4 * 200 / 3, 0);
  });

  it("leaves the terminal where it is while it has no height, as in a hidden pane", async () => {
    await fixture.linesAsync(20);
    bar.style.display = "none";

    scrollbar.sync();
    bar.dispatchEvent(new Event("scroll"));

    expect([bar.querySelector<HTMLElement>("div")?.style.height, terminal.buffer.active.viewportY]).toEqual(["0px", 15]);
  });

  it("takes the scroll its own move makes for its own, leaving the terminal where it has gone since", async () => {
    await fixture.linesAsync(20);
    terminal.scrollToLine(3);
    const scrolled: Promise<unknown> = fixture.scrolledAsync();

    scrollbar.sync();
    terminal.scrollToLine(10);
    await scrolled;
    await fixture.settledAsync();

    expect([terminal.buffer.active.viewportY, bar.scrollTop]).toEqual([10, 10 * 40]);
  });

  it("follows a move of the bar whose scroll event hasn't come yet when its waiting sync runs, rather than moving the bar back", async () => {
    await fixture.linesAsync(20);
    fixture.holdFrames();
    await fixture.writeAsync("x");

    bar.scrollTop = 4 * 40;
    fixture.runFrames();

    expect([terminal.buffer.active.viewportY, bar.scrollTop]).toEqual([4, 4 * 40]);
  });

  it("measures its box once in the frame after output streams in, and once for the scroll it makes, not once for each line", async () => {
    const shown: Promise<unknown> = fixture.scrolledAsync();
    await fixture.linesAsync(20);
    await shown;
    const reads: () => number = fixture.countReads();
    fixture.holdFrames();
    await Promise.all(Array.from({ length: 50 }, (_, i) => fixture.writeAsync(`more ${i}\r\n`)));
    const scrolled: Promise<unknown> = fixture.scrolledAsync();

    const placing: number = fixture.runFrames();
    await scrolled;
    const following: number = fixture.runFrames();

    expect([reads(), placing, following, fixture.rangeOf(), bar.scrollTop]).toEqual([2, 0, 0, 70 * 40, 65 * 40]);
  });

  it("drops the measure it has waiting when it's disposed", async () => {
    await fixture.linesAsync(20);
    const cancel: MockInstance<typeof cancelAnimationFrame> = vi.spyOn(window, "cancelAnimationFrame");
    await fixture.writeAsync("more\r\n");

    scrollbar.dispose();

    expect([cancel.mock.calls.length, fixture.rangeOf()]).toEqual([1, 20 * 40]);
  });

  it("gives a focus it gets back to the terminal", () => {
    bar.focus();

    expect(document.activeElement).toBe(terminal.textarea);
  });

  it("follows nothing and moves nothing once disposed", async () => {
    await fixture.linesAsync(20);
    scrollbar.dispose();

    terminal.scrollToLine(0);
    bar.dispatchEvent(new Event("scroll"));
    bar.focus();

    expect([bar.scrollTop, terminal.buffer.active.viewportY, document.activeElement]).toEqual([15 * 40, 0, bar]);
  });
});
