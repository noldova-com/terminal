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

import { CommandPromptReading } from "../../src/models/command-prompt-reading.ts";
import { CursorLine } from "../../src/models/cursor-line.ts";

describe("CommandPromptReading", () => {
  it("is at the prompt when the line starts with its folder, at an empty one when nothing follows, and at none without a folder", () => {
    const empty: CursorLine = new CursorLine("C:\\work>", "C:\\work>", "t");
    const typed: CursorLine = new CursorLine("C:\\work>dir", "C:\\work>dir", "t");
    const readings: readonly CommandPromptReading[] = [new CommandPromptReading("C:\\work", empty, 1, 2), new CommandPromptReading("C:\\work", typed, 1, 2),
      new CommandPromptReading("C:\\", empty, 1, 2), new CommandPromptReading(null, empty, 1, 2)];

    assert.deepEqual(readings.map(t => t.isAtPrompt), [true, true, false, false]);
    assert.deepEqual(readings.map(t => t.isAtEmptyPrompt), [true, false, false, false]);
  });
});
