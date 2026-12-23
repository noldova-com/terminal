/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { IdleTimers } from "./idle-timers.fixture.ts";

describe("IdleTimers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves the fake clock, running each timer whose time comes", async () => {
    const ran: string[] = [];
    IdleTimers.useFake();
    setTimeout(() => ran.push("timeout"), 10);
    requestAnimationFrame(() => ran.push("frame"));
    const interval: ReturnType<typeof setInterval> = setInterval(() => ran.push("interval"), 15);

    await IdleTimers.advanceAsync(20);
    clearInterval(interval);

    expect(ran.sort()).toEqual(["frame", "interval", "timeout"]);
  });

  it("moves past an idle callback that asks for another while it is the only timer, as xterm's idle tasks do", async () => {
    IdleTimers.useFake();
    setTimeout(() => requestIdleCallback(() => requestIdleCallback(() => undefined)), 10);

    await expect(IdleTimers.advanceAsync(10)).resolves.toBeUndefined();
  });

  it("fails once moving the clock takes longer than its limit, and names the timer that keeps it busy", async () => {
    let isBusy: boolean = true;
    const askAgain = (): void => {
      if (isBusy)
        setTimeout(askAgain, 0);
    };
    IdleTimers.useFake();
    askAgain();

    const moving: Promise<void> = IdleTimers.advanceAsync(100_000_000, 100);

    try {
      await expect(moving).rejects.toThrow(/^The fake clock moved \d+ of 100000000 ms in 100 ms, with \d+ timers waiting\. A real timer of 0 ms took \d+ ms in the visible page\. Timers asked for meanwhile:\n\d+ x setTimeout\(0\) at askAgain /u);
    }
    finally {
      isBusy = false;
    }
  });

  it("says so when no timer was asked for while the clock couldn't move", async () => {
    const moving: MockInstance<typeof vi.advanceTimersByTimeAsync> = vi.spyOn(vi, "advanceTimersByTimeAsync").mockImplementationOnce(() => new Promise<never>(() => undefined));
    IdleTimers.useFake();

    try {
      await expect(IdleTimers.advanceAsync(10, 20)).rejects.toThrow(/moved 0 of 10 ms in 20 ms, with 0 timers waiting\..*Timers asked for meanwhile: none$/u);
    }
    finally {
      moving.mockRestore();
    }
  });

  it("puts the real timers back with Vitest's own call", () => {
    const { setTimeout: realSetTimeout, setInterval: realSetInterval, requestAnimationFrame: realRequestAnimationFrame }: typeof globalThis = globalThis;
    IdleTimers.useFake();

    vi.useRealTimers();

    expect([globalThis.setTimeout === realSetTimeout, globalThis.setInterval === realSetInterval, globalThis.requestAnimationFrame === realRequestAnimationFrame]).toEqual([true, true, true]);
  });
});
