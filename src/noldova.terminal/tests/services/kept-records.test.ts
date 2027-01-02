/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { TerminalLine, TerminalTextRun } from "@noldova/terminal.protocol";
import { describe, it } from "vitest";

import { KeptRecords } from "../../src/services/kept-records.ts";

const line = new TerminalLine("ls", false, [new TerminalTextRun(2, -1, -1, 0)]).toJson();

describe("KeptRecords", () => {
  it("reads each line with its marks as it was written", () => {
    const records: readonly object[] = [
      { line, marks: [{ kind: "Line", text: "ls", startedAt: 1 }, { kind: "Output" }] }, { marks: [{ kind: "Line", text: null, startedAt: null }] },
      { marks: [{ kind: "Shell", note: "Closed." }] }, { marks: [{ kind: "End", exitCode: 0, endedAt: 2 }] }, { line }
    ];

    assert.deepEqual(KeptRecords.parse(records.map(t => `${JSON.stringify(t)}\n`).join("")), records);
    assert.deepEqual(KeptRecords.parse(""), []);
    assert.equal(KeptRecords.parse(KeptRecords.gap).length, 2);
  });

  it.each([
    ["its end is cut off", JSON.stringify({ line })], ["it isn't JSON", "{\n"], ["it has neither a line nor marks", "{}\n"], ["it is null", "null\n"], ["its line is another thing", "{\"line\":1}\n"],
    ["its marks are no list", "{\"marks\":1}\n"], ["a mark is null", "{\"marks\":[null]}\n"], ["a mark has an unknown kind", "{\"marks\":[{\"kind\":\"Other\"}]}\n"],
    ["a command has no text", "{\"marks\":[{\"kind\":\"Line\",\"startedAt\":1}]}\n"], ["a command's start is no time", "{\"marks\":[{\"kind\":\"Line\",\"text\":\"ls\",\"startedAt\":\"1\"}]}\n"],
    ["a note is missing", "{\"marks\":[{\"kind\":\"Shell\"}]}\n"], ["an exit code is missing", "{\"marks\":[{\"kind\":\"End\",\"endedAt\":1}]}\n"], ["an end's time is missing", "{\"marks\":[{\"kind\":\"End\",\"exitCode\":1}]}\n"]
  ])("refuses a text in which one line is damaged: %s", (_, text) => {
    assert.throws(() => KeptRecords.parse(`${JSON.stringify({ line })}\n${text}`));
  });
});
