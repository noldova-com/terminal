/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { ProtocolReader, TerminalCommandRecorded } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalCommandRecordedTests {
  @TestMethod
  public writesAndReadsItsWireForm(): void {
    const json: object = { sessionId: "s1", offset: 42, entryId: "e1", isUndoable: false, reasons: ["Ran outside the project."], changeCount: 3,
      isUndone: false, command: "npm run build" };
    const recorded: TerminalCommandRecorded = TerminalCommandRecorded.fromJson(json);

    Expect.same(["s1", 42, "e1", false, ["Ran outside the project."], 3, false, "npm run build"],
      [recorded.sessionId, recorded.offset, recorded.entryId, recorded.isUndoable, recorded.reasons, recorded.changeCount, recorded.isUndone, recorded.command]);
    Expect.same(json, recorded.toJson());
    Expect.same(json, new TerminalCommandRecorded("s1", 42, "e1", false, ["Ran outside the project."], 3, false, "npm run build").toJson());
    Expect.same([false, ""], [new TerminalCommandRecorded("s1", 0, "e1", true, [], 0).isUndone, new TerminalCommandRecorded("s1", 0, "e1", true, [], 0).command]);
    Expect.same(true, TerminalCommandRecorded.fromJson({ ...json, reasons: [], isUndone: true, command: "" }).isUndone);
  }

  @TestMethod
  public readsFromAReaderWithPathsUnderTheReaders(): void {
    const json: object = { sessionId: "s1", offset: 42, entryId: "e1", isUndoable: true, reasons: [], changeCount: 3, isUndone: false, command: "ls" };

    Expect.same(json, TerminalCommandRecorded.fromReader(ProtocolReader.fromValue(json)).toJson());
    Expect.throwsMatching(() => TerminalCommandRecorded.fromReader(ProtocolReader.fromValue({ ...json, offset: -1 }, "$.recorded")), { name: "JsonException", path: "$.recorded.offset" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromReader(ProtocolReader.fromValue({ ...json, reasons: ["r"] }, "$.recorded")), { name: "JsonException", path: "$.recorded.reasons" });
  }

  @TestMethod
  public keepsItsOwnCopyOfTheReasonsAndTakesUpTo32(): void {
    const reasons: string[] = ["a"];
    const recorded: TerminalCommandRecorded = new TerminalCommandRecorded("s1", 0, "e1", false, reasons, 0);
    reasons.push("b");

    Assert.areEqual(1, recorded.reasons.length);
    Assert.areEqual(32, new TerminalCommandRecorded("s1", 0, "e1", false, new Array<string>(32).fill("r".repeat(200)), 0).reasons.length);
    Assert.areEqual(Number.MAX_SAFE_INTEGER, new TerminalCommandRecorded("s1", Number.MAX_SAFE_INTEGER, "e1", true, [], Number.MAX_SAFE_INTEGER).offset);
  }

  @TestMethod
  public refusesBlankIdsAndOffsetsOrCountsOutOfRange(): void {
    for (const id of ["", " "]) {
      Expect.throwsMatching(() => new TerminalCommandRecorded(id, 0, "e1", true, [], 0), { name: "ArgumentException", parameterName: "sessionId" });
      Expect.throwsMatching(() => new TerminalCommandRecorded("s1", 0, id, true, [], 0), { name: "ArgumentException", parameterName: "entryId" });
    }
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      Expect.throwsMatching(() => new TerminalCommandRecorded("s1", value, "e1", true, [], 0), { name: "ArgumentOutOfRangeException", parameterName: "offset" });
      Expect.throwsMatching(() => new TerminalCommandRecorded("s1", 0, "e1", true, [], value), { name: "ArgumentOutOfRangeException", parameterName: "changeCount" });
    }
  }

  @TestMethod
  public refusesTooManyBlankOrTooLongReasonsAndReasonsForAnUndoableCommand(): void {
    Expect.throwsMatching(() => new TerminalCommandRecorded("s1", 0, "e1", false, new Array<string>(33).fill("r"), 0),
      { name: "ArgumentException", parameterName: "reasons", message: "The value must hold at most 32 reasons. (Parameter 'reasons')" });
    for (const reason of [" ", "r".repeat(201)])
      Expect.throwsMatching(() => new TerminalCommandRecorded("s1", 0, "e1", false, [reason], 0), { name: "ArgumentException", parameterName: "reasons" });
    Expect.throwsMatching(() => new TerminalCommandRecorded("s1", 0, "e1", true, ["r"], 0),
      { name: "ArgumentException", parameterName: "reasons", message: "The value must give no reasons when isUndoable is true. (Parameter 'reasons')" });
  }

  @TestMethod
  public refusesAnUndoneCommandThatIsUndoableOrGivesReasonsAndAnOverlongCommand(): void {
    Expect.throwsMatching(() => new TerminalCommandRecorded("s1", 0, "e1", true, [], 0, true),
      { name: "ArgumentException", parameterName: "isUndone", message: "The value must be neither undoable nor give reasons when isUndone is true. (Parameter 'isUndone')" });
    Expect.throwsMatching(() => new TerminalCommandRecorded("s1", 0, "e1", false, ["r"], 0, true), { name: "ArgumentException", parameterName: "isUndone" });
    Expect.throwsMatching(() => new TerminalCommandRecorded("s1", 0, "e1", false, [], 0, false, "a".repeat(1_048_577)), { name: "ArgumentException", parameterName: "command" });
    Assert.areEqual(1_048_576, new TerminalCommandRecorded("s1", 0, "e1", false, [], 0, true, "a".repeat(1_048_576)).command.length);
  }

  @TestMethod
  public refusesAMissingUnknownOrInvalidFieldAtItsPath(): void {
    const json: Record<string, unknown> = { sessionId: "s1", offset: 0, entryId: "e1", isUndoable: true, reasons: [], changeCount: 0, isUndone: false, command: "" };

    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, extra: 1 }), { name: "JsonException", path: "$.extra" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, offset: -1 }), { name: "JsonException", path: "$.offset" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, isUndoable: "yes" }), { name: "JsonException", path: "$.isUndoable" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, reasons: [" "] }), { name: "JsonException", path: "$.reasons.0" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, reasons: new Array<string>(33).fill("r") }), { name: "JsonException", path: "$.reasons" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, reasons: ["r"] }), { name: "JsonException", path: "$.reasons" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, changeCount: undefined }), { name: "JsonException", path: "$.changeCount" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, isUndone: undefined }), { name: "JsonException", path: "$.isUndone" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, isUndone: true }), { name: "JsonException", path: "$.isUndone" });
    Expect.throwsMatching(() => TerminalCommandRecorded.fromJson({ ...json, command: null }), { name: "JsonException", path: "$.command" });
  }
}
