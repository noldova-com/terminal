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
    globalThis.setTimeout = IdleTimers.count("setTimeout", globalThis.setTimeout);
    globalThis.setInterval = IdleTimers.count("setInterval", globalThis.setInterval);
    globalThis.requestAnimationFrame = IdleTimers.count("requestAnimationFrame", globalThis.requestAnimationFrame);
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

  private static count<T extends (...values: never[]) => unknown>(name: string, timer: T): T {
    return new Proxy(timer, {
      apply: (target: T, scope: unknown, values: unknown[]): unknown => {
        const callers: string = String(new Error("asked").stack).split("\n").slice(2, 6).map(t => t.trim()).join(" < ");
        const key: string = `${name}(${String(values[1])}) ${callers}`;
        IdleTimers.asked.set(key, (IdleTimers.asked.get(key) ?? 0) + 1);
        return Reflect.apply(target, scope, values);
      }
    });
  }

  private static describeAsked(): string {
    return [...IdleTimers.asked].sort((x, y) => y[1] - x[1]).slice(0, IdleTimers.NAMED).map(t => `\n${t[1]} x ${t[0]}`).join("") || " none";
  }
}
