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

import { DrawnRow } from "../../src/models/drawn-row.ts";
import { Resources } from "../../src/resources.ts";

/** Enough that a row which grows by one column each time is trimmed a few times. */
const UPDATES: number = 2 * Resources.drawnRowTrimLength + 100;

describe("DrawnRow", () => {
  it.each([
    ["small prints, each read", (row: DrawnRow) => {
      row.print("ab");
      void row.column;
    }],
    ["small prints", (row: DrawnRow) => row.print("ab")],
    ["wide letters", (row: DrawnRow) => row.print("\u5bc6")],
    ["letters over others", (row: DrawnRow) => {
      row.moveTo(row.column - 1);
      row.print("abc");
    }],
    ["columns put in", (row: DrawnRow) => {
      row.print("ab");
      row.moveTo(0);
      row.insert(1_000_000);
    }],
    ["tabs", (row: DrawnRow) => row.print("\t")],
    ["tabs with letters", (row: DrawnRow) => row.print("\t\tx")],
    ["accents", (row: DrawnRow) => row.print(row.isEmpty ? "a" : "\u0301\u0301")],
    ["accents on each letter", (row: DrawnRow) => row.print("a\u0301\u0302")]
  ])("keeps a bounded row whatever comes: %s", (_name, update) => {
    const row: DrawnRow = new DrawnRow(1_000_000);
    let columns: number = 0;
    let longest: number = 0;
    for (let index: number = 0; index < UPDATES; index++) {
      update(row);
      if (index % 100 === 0) {
        columns = Math.max(columns, row.column);
        longest = Math.max(longest, row.text.length);
      }
    }

    assert.ok(columns <= Resources.drawnRowTrimLength, `The cursor stood in column ${columns}.`);
    assert.ok(longest <= 3 * Resources.drawnRowTrimLength, `The row kept ${longest} characters.`);
  });

  it("keeps a letter's first accents alone", () => {
    const row: DrawnRow = new DrawnRow();
    row.print(`a${"\u0301".repeat(1_000)}b`);

    assert.equal(row.text, `a${"\u0301".repeat(Resources.maximumCellLength - 1)}b`);
  });

  it("blanks half a wide letter whose other half was dropped with the row's start", () => {
    const row: DrawnRow = new DrawnRow();
    row.print(`${"\u5bc6".repeat(Resources.maximumSecretPromptLength)}a`);
    row.moveTo(0);
    row.print("x");

    assert.equal(row.isCut, true);
    assert.equal(row.text.slice(0, 2), "x\u5bc6");
  });
});
