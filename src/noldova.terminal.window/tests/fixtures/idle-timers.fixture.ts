/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { vi } from "vitest";

export class IdleTimers {
  private static readonly LIMIT: number = 10_000;
  private static readonly NAMED: number = 5;
  private static readonly realSetTimeout: typeof setTimeout = globalThis.setTimeout.bind(globalThis);
  private static readonly realClearTimeout: typeof clearTimeout = globalThis.clearTimeout.bind(globalThis);
  private static readonly readRealTime: () => number = performance.now.bind(performance);
  private static readonly asked: Map<string, number> = new Map();

  public static useFake(): void {
    vi.useFakeTimers({ toNotFake: ["requestIdleCallback", "cancelIdleCallback"] });
    IdleTimers.countTimeouts(globalThis.setTimeout);
    IdleTimers.countIntervals(globalThis.setInterval);
    IdleTimers.countFrames(globalThis.requestAnimationFrame);
  }

  public static async advanceAsync(milliseconds: number, limit: number = IdleTimers.LIMIT): Promise<void> {
    IdleTimers.asked.clear();
    const startedAt: number = Date.now();
    let guard: ReturnType<typeof setTimeout> | undefined;
    const late: Promise<never> = new Promise<never>((_, reject) => {
      guard = IdleTimers.realSetTimeout(() => {
        const stall: string = `The fake clock moved ${Date.now() - startedAt} of ${milliseconds} ms in ${limit} ms, with ${vi.getTimerCount()} timers waiting`;
        const timers: string = IdleTimers.describeAsked();
        const askedAt: number = IdleTimers.readRealTime();
        IdleTimers.realSetTimeout(() => reject(new Error(
          `${stall}. A real timer of 0 ms took ${Math.round(IdleTimers.readRealTime() - askedAt)} ms in the ${document.visibilityState} page. Timers asked for meanwhile:${timers}`)));
      }, limit);
    });
    try {
      await Promise.race([vi.advanceTimersByTimeAsync(milliseconds), late]);
    }
    finally {
      IdleTimers.realClearTimeout(guard);
    }
  }

  private static countTimeouts(fake: typeof setTimeout): void {
    globalThis.setTimeout = Object.assign(<T extends unknown[]>(handler: (...values: T) => void, delay?: number, ...values: T) => {
      IdleTimers.note(`setTimeout(${delay})`);
      return fake(handler, delay, ...values);
    }, fake);
  }

  private static countIntervals(fake: typeof setInterval): void {
    globalThis.setInterval = Object.assign(<T extends unknown[]>(handler: (...values: T) => void, delay?: number, ...values: T) => {
      IdleTimers.note(`setInterval(${delay})`);
      return fake(handler, delay, ...values);
    }, fake);
  }

  private static countFrames(fake: typeof requestAnimationFrame): void {
    globalThis.requestAnimationFrame = (draw: FrameRequestCallback): number => {
      IdleTimers.note("requestAnimationFrame()");
      return fake(draw);
    };
  }

  private static note(timer: string): void {
    const callers: string = String(new Error("asked").stack).split("\n").slice(3, 7).map(t => t.trim()).join(" < ");
    const key: string = `${timer} ${callers}`;
    IdleTimers.asked.set(key, (IdleTimers.asked.get(key) ?? 0) + 1);
  }

  private static describeAsked(): string {
    return [...IdleTimers.asked].sort((x, y) => y[1] - x[1]).slice(0, IdleTimers.NAMED).map(t => `\n${t[1]} x ${t[0]}`).join("") || " none";
  }
}
