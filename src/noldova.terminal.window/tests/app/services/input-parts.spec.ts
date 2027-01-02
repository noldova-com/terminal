/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources } from "@noldova/terminal.protocol";
import { describe, expect, it } from "vitest";

import { InputParts } from "../../../src/app/services/input-parts.ts";

describe("InputParts", () => {
  const limit: number = ProtocolResources.maximumInputLength;

  it.each([
    ["nothing", String.empty, []], ["one below the limit", "x".repeat(limit - 1), [limit - 1]], ["the limit", "x".repeat(limit), [limit]], ["one above it", "x".repeat(limit + 1), [limit, 1]],
    ["a character of two units that ends at the limit", `${"x".repeat(limit - 2)}\u{1f600}y`, [limit, 1]],
    ["one across the limit", `${"x".repeat(limit - 1)}\u{1f600}${"y".repeat(limit - 2)}\u{1f600}z`, [limit - 1, limit, 3]],
    ["half a character across the limit", `${"x".repeat(limit - 1)}\ud83dy`, [limit, 1]]
  ])("splits %s in order, with nothing lost", (_name, text, lengths) => {
    const parts: readonly string[] = InputParts.split(text);

    expect(parts.map(t => t.length)).toEqual(lengths);
    expect(parts.join(String.empty) === text).toBe(true);
  });
});
