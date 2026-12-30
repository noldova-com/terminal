/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ArgumentException } from "@noldova/context.exceptions";
import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { ProtocolReader, TerminalCommandRecorded, TerminalCommandRow } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalCommandRowTests {
  private static readonly recorded: object = { sessionId: "s1", offset: 8, entryId: "e1", isUndoable: true, reasons: [], changeCount: 1, isUndone: false, command: "ls" };

  @TestMethod
  public writesAndReadsItsWireForm(): void {
    const json: object = { rowsAbove: 2, recorded: TerminalCommandRowTests.recorded };
    const row: TerminalCommandRow = TerminalCommandRow.fromReader(ProtocolReader.fromValue(json));

    Expect.same([2, "e1", 1], [row.rowsAbove, row.recorded.entryId, row.recorded.changeCount]);
    Expect.same(json, row.toJson());
    Expect.same(json, new TerminalCommandRow(2, TerminalCommandRecorded.fromJson(TerminalCommandRowTests.recorded)).toJson());
  }

  @TestMethod
  public refusesRowsOutOfRangeAndAFieldItDoesntKnowOrCannotRead(): void {
    const recorded: TerminalCommandRecorded = TerminalCommandRecorded.fromJson(TerminalCommandRowTests.recorded);

    Assert.throws(() => new TerminalCommandRow(-1, recorded), ArgumentException);
    Assert.throws(() => new TerminalCommandRow(0.5, recorded), ArgumentException);
    Expect.throwsMatching(() => TerminalCommandRow.fromReader(ProtocolReader.fromValue({ rowsAbove: -1, recorded: TerminalCommandRowTests.recorded })), { name: "JsonException", path: "$.rowsAbove" });
    Expect.throwsMatching(() => TerminalCommandRow.fromReader(ProtocolReader.fromValue({ rowsAbove: 0, recorded: TerminalCommandRowTests.recorded, row: 1 })), { name: "JsonException", path: "$.row" });
    Expect.throwsMatching(() => TerminalCommandRow.fromReader(ProtocolReader.fromValue({ rowsAbove: 0, recorded: null })), { name: "JsonException", path: "$.recorded" });
    Expect.throwsMatching(() => TerminalCommandRow.fromReader(ProtocolReader.fromValue({ rowsAbove: 0, recorded: { ...TerminalCommandRowTests.recorded, entryId: "" } })), { name: "JsonException", path: "$.recorded.entryId" });
  }
}
