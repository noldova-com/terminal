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

import { PrintedText } from "../../src/services/printed-text.ts";

describe("PrintedText", () => {
  it("finds text other than spaces and control characters, outside escape sequences, at a line's end or at the end of what arrived", () => {
    assert.deepEqual(["a.txt\r\n", "\u001b[32mdone", "\t\u001b]0;title\u0007 \r\n\r\n", "\u001b[?1049h\u001b[2J\u001b[H", "日本", "\u001b[7m top \u001b[0m", String.empty]
      .map(t => new PrintedText().isVisible(t)), [true, true, false, false, true, true, false]);
  });

  it("takes text the same write overwrites with spaces after a carriage return as erased, as zsh's mark for a line without an end", () => {
    const mark: string = `\u001b[1m\u001b[7m%\u001b[27m\u001b[1m\u001b[0m${" ".repeat(79)}\r \r`;

    assert.deepEqual([mark, "abc\r   \r", "abc\r  ", "10%\r20%\r", "abc\r\n", "%   \r \r\n"].map(t => new PrintedText().isVisible(t)),
      [false, false, true, true, true, false]);
  });

  it("takes zsh's mark for a line without an end as erased when it arrives a byte or a part at a time, and text after it as printed", () => {
    const mark: string = `\u001b[1m\u001b[7m%\u001b[27m\u001b[1m\u001b[0m${" ".repeat(79)}\r \r`;
    const byByte: PrintedText = new PrintedText();
    const byParts: PrintedText = new PrintedText();
    const rootMark: PrintedText = new PrintedText();

    assert.deepEqual([[...mark].some(t => byByte.isVisible(t)), [mark.slice(0, 20), mark.slice(20, 60), mark.slice(60)].some(t => byParts.isVisible(t)),
      [mark.replace("%", "#"), "done"].map(t => rootMark.isVisible(t))], [false, false, [false, true]]);
  });

  it("finds text that a line's end follows in a later write, and text left after a carriage return in an earlier one", () => {
    const text: PrintedText = new PrintedText();
    const overwritten: PrintedText = new PrintedText();

    assert.deepEqual([["%", "\r\n"].map(t => text.isVisible(t)), ["10%", "\r", "20%"].map(t => overwritten.isVisible(t))], [[false, true], [true, true, true]]);
  });

  it("keeps an escape sequence that arrives in parts apart from the text after it", () => {
    const text: PrintedText = new PrintedText();

    assert.deepEqual([text.isVisible("\u001b]0;ti"), text.isVisible("tle\u0007\u001b[3"), text.isVisible("2m"), text.isVisible("d")], [false, false, false, true]);
  });
});
