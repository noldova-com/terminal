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

import { CursorLine } from "../../src/models/cursor-line.ts";

describe("CursorLine", () => {
  it("is exactly a prompt only when nothing but blanks follows it and the cursor stands right behind it", () => {
    const lines: readonly CursorLine[] = [new CursorLine("C:\\>   ", "C:\\>", "t"), new CursorLine("C:\\>dir", "C:\\>", "t"), new CursorLine("C:\\> ", "C:\\> ", "t"),
      new CursorLine("C:\\work>", "C:\\work>", "t")];

    assert.deepEqual(lines.map(t => t.isExactly("C:\\>")), [true, false, false, false]);
    assert.deepEqual(lines.map(t => t.startsWith("C:\\>")), [true, true, true, false]);
  });
});
