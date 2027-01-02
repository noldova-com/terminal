/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { ClearMark } from "../../src/services/clear-mark.ts";

describe("ClearMark", () => {
  it("finds the last place it fits, in a short output, a long one and one that lost its start, and holds no text", () => {
    const before: string = Array.from({ length: 200_000 }, (_, t) => `line ${t} ü\r\n`).join("");
    const prompt: string = `marks ${"that repeat at each prompt ".repeat(40)}$ `;
    const markOf: (...sent: string[]) => string = (...sent) => {
      const received: ClearMark = new ClearMark();
      sent.forEach(t => received.append(t));
      return received.toText();
    };
    const mark: string = markOf(...before.match(/[^]{1,5000}/gu) ?? [], prompt);

    assert.equal(ClearMark.find(mark, `${before}${prompt}later${prompt}`, false), before.length + prompt.length);
    assert.equal(ClearMark.find(mark, `${before.slice(-100_000)}${prompt}later${prompt}`, true), 100_000 + prompt.length);
    assert.equal(ClearMark.find(mark, `${before.slice(-1_000)}${prompt}later`, true), 1_000 + prompt.length);
    assert.equal(ClearMark.find(mark, "all of it is later", true), null);
    assert.equal(ClearMark.find(markOf("$ "), "$ a\r\n$ b", false), 2);
    assert.equal(ClearMark.find(markOf(""), "$ a", false), null);
    assert.equal(ClearMark.find(null, "$ a", false), null);
    assert.equal(ClearMark.find("nonsense", "$ a", true), null);
    assert.doesNotMatch(mark, /line/u);
  });

  it("proves a place only in a whole replay that has the same output up to there", () => {
    const received: ClearMark = new ClearMark();
    received.append("$ one\r\n");
    const mark: string = received.toText();

    assert.deepEqual([
      ClearMark.prove(mark, "$ one\r\n$ two", false), ClearMark.prove(mark, "$ one\r\n$ two", true), ClearMark.prove(mark, "$ six\r\n$ two", false), ClearMark.prove(mark, "$ one", false),
      ClearMark.prove(null, "$ one\r\n", false), ClearMark.prove("7", "$ one\r\n", false)
    ], [7, null, null, null, null, null]);
  });

  it("starts anew after a reset, and keeps nothing of a replay whose output no one gets to see", () => {
    const received: ClearMark = new ClearMark();
    received.discard("$ one\r\n");
    const [hidden, replay]: readonly [string, string] = [received.toText(), "$ one\r\n$ two"];
    received.reset();
    received.append("$ ");

    assert.deepEqual([ClearMark.findDiscarded(hidden, replay, false), ClearMark.findDiscarded(received.toText(), replay, false), ClearMark.find(received.toText(), replay, false)], [7, 0, 2]);
  });

  it("hides nothing for a mark made before the shell sent anything", () => {
    const received: ClearMark = new ClearMark();
    received.discard("");
    const mark: string = received.toText();

    assert.deepEqual([false, true].map(t => ClearMark.findDiscarded(mark, "$ one\r\n$ two", t)), [0, 0]);
  });

  it("hides the start of a replay that was cut right before a hidden place, and takes no place for it that only looks alike", () => {
    const received: ClearMark = new ClearMark();
    received.discard("$ one\r\n");
    const mark: string = received.toText();
    const alike: string = mark.replaceAll(/[0-9a-f]{64}/gu, "0".repeat(64));

    assert.deepEqual([ClearMark.findDiscarded(mark, "ne\r\n$ two", true), ClearMark.find(mark, "$ one\r\n$ two", true), ClearMark.find(alike, "$ one\r\n$ two", true)], [9, 7, null]);
  });
});
