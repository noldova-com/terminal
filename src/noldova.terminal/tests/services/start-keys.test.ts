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
  let refusal: Error | null;
  let typed: string[];
  let failures: unknown[];
  let gaveUp: number;
  let keys: StartKeys;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    isStarting = true;
    refusal = null;
    typed = [];
    failures = [];
    gaveUp = 0;
    keys = new StartKeys(() => isStarting, (text, failed) => {
      typed.push(text);
      if (!Object.isNull(refusal))
        failed?.(refusal);
    }, t => failures.push(t), () => {
      gaveUp++;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("types what comes before an interrupt at once, and keeps the interrupt and what follows until the script runs, in their order", () => {
    keys.type("a");
    keys.type("\u0003");
    keys.type("ls\r");
    const before: readonly string[] = [...typed];

    keys.release();
    keys.type("\u0003");

    assert.deepEqual([before, typed, gaveUp, vi.getTimerCount()], [["a"], ["a", "\u0003ls\r", "\u0003"], 0, 0]);
  });

  it("types an interrupt at once when the shell isn't starting", () => {
    isStarting = false;

    keys.type("\u0003");

    assert.deepEqual(typed, ["\u0003"]);
  });

  it("tells which keys would wait: an interrupt while the shell starts, and all that follows it", () => {
    const before: readonly boolean[] = ["a", "\u0003"].map(t => keys.holds(t));
    keys.type("\u0003");
    const during: boolean = keys.holds("a");

    keys.release();

    assert.deepEqual([before, during, keys.holds("a"), keys.holds("\u0003")], [[false, true], true, false, false]);
  });

  it("types what it kept once the script took too long, tells so, and keeps nothing after that", () => {
    keys.type("\u0003");
    vi.advanceTimersByTime(Resources.startInterruptMilliseconds - 1);
    const before: readonly number[] = [typed.length, gaveUp];

    vi.advanceTimersByTime(1);
    keys.type("\u0003");

    assert.deepEqual([before, typed, gaveUp], [[0, 0], ["\u0003", "\u0003"], 1]);
  });

  it("types all it kept in one piece, and tells once why the shell refused it, those first who typed it", () => {
    const early: unknown[] = [];
    refusal = new Error("The shell takes nothing.");
    const other: StartKeys = new StartKeys(() => true, (_text, failed) => failed?.(refusal), t => failures.push(t), () => undefined);
    for (const each of [keys, other]) {
      each.type("\u0003");
      each.type("a", each === other ? t => early.push(t) : null);
      each.type("b", each === other ? t => early.push(t) : null);
      each.release();
    }

    assert.deepEqual([typed, failures, early], [["\u0003ab"], [refusal], [refusal]]);
  });

  it("forgets what it kept once dropped, and types nothing of it later", () => {
    keys.type("\u0003");
    keys.type("ls\r");

    keys.drop();
    keys.release();
    vi.advanceTimersByTime(Resources.startInterruptMilliseconds);

    assert.deepEqual([typed, gaveUp, vi.getTimerCount()], [[], 0, 0]);
  });

  it("makes an interrupt typed after a drop wait again while the shell still starts", () => {
    keys.type("\u0003old");
    keys.drop();

    keys.type("\u0003");
    const before: number = typed.length;
    keys.release();

    assert.deepEqual([before, typed, vi.getTimerCount()], [0, ["\u0003"], 0]);
  });

  it("takes an interrupt character in a bracketed paste for text, alone and after an interrupt, until a second interrupt comes", () => {
    const paste: string = "\u001b[200~a\u0003b\u001b[201~";

    keys.type(paste);
    const alone: readonly string[] = [...typed];
    keys.type("\u0003");
    keys.type(paste);
    const kept: number = typed.length;
    keys.type("\u0003");

    assert.deepEqual([alone, kept, typed, gaveUp], [[paste], 1, [paste, `\u0003${paste}\u0003`], 1]);
  });

  it.each([["apart", ["\u0003", "ls\r", "\u0003"]], ["at once", ["\u0003\u0003"]]])("lets a second interrupt through with all it kept, typed %s", (_name, texts) => {
    for (const text of texts)
      keys.type(text);
    keys.type("a");

    assert.deepEqual([typed, gaveUp, vi.getTimerCount()], [[texts.join(String.empty), "a"], 1, 0]);
  });
});
