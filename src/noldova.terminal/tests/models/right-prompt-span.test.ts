/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { RightPromptSpan } from "../../src/models/right-prompt-span.ts";

describe("RightPromptSpan", () => {
  it("holds its start, and no end until one is set", () => {
    const span: RightPromptSpan = new RightPromptSpan(3);
    const open: number | null = span.end;

    span.end = 9;

    assert.deepEqual([span.start, open, span.end], [3, null, 9]);
  });
});
