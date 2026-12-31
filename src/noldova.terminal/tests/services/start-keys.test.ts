/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { afterEach, beforeEach, describe, it, vi } from "vitest";

import { Resources } from "../../src/resources.ts";
import { StartKeys } from "../../src/services/start-keys.ts";

describe("StartKeys", () => {
  let isStarting: boolean;
  let typed: string[];
  let failures: unknown[];
  let keys: StartKeys;

  function type(text: string): void {
    keys.type(text, () => typed.push(text));
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    isStarting = true;
    typed = [];
    failures = [];
    keys = new StartKeys(() => isStarting, t => failures.push(t));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("types what comes before an interrupt at once, and keeps the interrupt and what follows until the script runs, in their order", () => {
    type("a");
    type("\u0003");
    type("ls\r");
    const before: readonly string[] = [...typed];

    keys.release();
    type("\u0003");

    assert.deepEqual([before, typed], [["a"], ["a", "\u0003", "ls\r", "\u0003"]]);
    assert.equal(vi.getTimerCount(), 0);
  });

  it("types an interrupt at once when the shell isn't starting", () => {
    isStarting = false;

    type("\u0003");

    assert.deepEqual(typed, ["\u0003"]);
  });

  it("types what it kept once the script took too long, and keeps nothing after that", () => {
    type("\u0003");
    vi.advanceTimersByTime(Resources.startInterruptMilliseconds - 1);
    const before: number = typed.length;

    vi.advanceTimersByTime(1);
    type("\u0003");

    assert.deepEqual([before, typed], [0, ["\u0003", "\u0003"]]);
  });

  it("goes on with what it kept when the shell refuses a part, and tells why", () => {
    const refusal: Error = new Error("The shell takes nothing.");
    keys.type("\u0003", () => {
      throw refusal;
    });
    type("a");

    keys.release();

    assert.deepEqual([failures, typed], [[refusal], ["a"]]);
  });

  it.each([["apart", ["\u0003", "ls\r", "\u0003"]], ["at once", ["\u0003\u0003"]]])("lets a second interrupt through with all it kept, typed %s", (_name, texts) => {
    for (const text of texts)
      type(text);
    type("a");

    assert.deepEqual(typed, [...texts, "a"]);
    assert.equal(vi.getTimerCount(), 0);
  });
});
