/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ArgumentException } from "@noldova/context.exceptions";
import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { EndedBy, TerminalAttachment, TerminalCommandRecorded, TerminalCommandRow, TerminalExit, TerminalInputStart, TerminalLineRange, TerminalShellKind,
  TerminalSize, WindowsPty } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalAttachmentTests {
  @TestMethod
  public writesAndReadsARunningTerminal(): void {
    const json: object = {
      sessionId: "s1",
      snapshot: "\u001b[1mprompt$ \u001b[0m",
      pending: "\u001b]0;ti",
      offset: 42,
      size: { cols: 80, rows: 24 },
      title: "bash",
      cwd: "/home/me",
      exit: null,
      windowsPty: null,
      stored: { start: 40, end: 1200, dropped: 25 },
      input: { rowsAbove: 1, column: 9, rightPrompt: null },
      commands: ["npm test", "git status"],
      shellKind: "Bash",
      commandRows: [{
        rowsAbove: 3,
        recorded: { sessionId: "s1", offset: 30, entryId: "e1", isUndoable: true, reasons: [], changeCount: 2, isUndone: false, command: "npm run format" }
      }]
    };
    const attachment: TerminalAttachment = TerminalAttachment.fromJson(json);

    Assert.areEqual("\u001b]0;ti", attachment.pending);
    Assert.areEqual("/home/me", attachment.cwd);
    Assert.areEqual(null, attachment.exit);
    Assert.areEqual(null, attachment.windowsPty);
    Expect.same([40, 1200, 25], [attachment.stored.start, attachment.stored.end, attachment.stored.dropped]);
    Expect.same([1, 9], [attachment.input?.rowsAbove, attachment.input?.column]);
    Expect.same(["npm test", "git status"], attachment.commands);
    Assert.areEqual(TerminalShellKind.Bash, attachment.shellKind);
    Expect.same([3, "e1", 2], [attachment.commandRows[0]?.rowsAbove, attachment.commandRows[0]?.recorded.entryId, attachment.commandRows[0]?.recorded.changeCount]);
    Expect.same(json, attachment.toJson());
  }

  @TestMethod
  public writesAndReadsAnEndedWindowsTerminal(): void {
    const attachment: TerminalAttachment = new TerminalAttachment(
      "s1", String.empty, String.empty, 0, new TerminalSize(120, 30), String.empty, null, new TerminalExit(1, EndedBy.Close), new WindowsPty(26100), new TerminalLineRange(0, 0), null, [],
      TerminalShellKind.Other);
    const json: object = {
      sessionId: "s1",
      snapshot: String.empty,
      pending: String.empty,
      offset: 0,
      size: { cols: 120, rows: 30 },
      title: String.empty,
      cwd: null,
      exit: { exitCode: 1, endedBy: "Close" },
      windowsPty: { backend: "conpty", buildNumber: 26100 },
      stored: { start: 0, end: 0, dropped: 0 },
      input: null,
      commands: [],
      shellKind: "Other",
      commandRows: []
    };

    Expect.same(json, attachment.toJson());
    Assert.areEqual(26100, TerminalAttachment.fromJson(json).windowsPty?.buildNumber);
    Assert.areEqual(EndedBy.Close, TerminalAttachment.fromJson(json).exit?.endedBy);
  }

  @TestMethod
  public refusesANegativeOffset(): void {
    Assert.throws(() => new TerminalAttachment("s1", String.empty, String.empty, -1, new TerminalSize(80, 24), String.empty, null, null, null, new TerminalLineRange(0, 0), null, [],
      TerminalShellKind.Bash), ArgumentException);
  }

  @TestMethod
  public refusesABlankWorkingFolder(): void {
    Assert.throws(() => new TerminalAttachment("s1", String.empty, String.empty, 0, new TerminalSize(80, 24), String.empty, " ", null, null, new TerminalLineRange(0, 0), null, [],
      TerminalShellKind.Bash), ArgumentException);
  }

  @TestMethod
  public refusesABlankSessionAndASnapshotPendingTailOrTitleLongerThanItsLimit(): void {
    const size: TerminalSize = new TerminalSize(80, 24);
    const stored: TerminalLineRange = new TerminalLineRange(0, 0);

    for (const sessionId of [String.empty, " "])
      Expect.throwsMatching(() => new TerminalAttachment(sessionId, String.empty, String.empty, 0, size, String.empty, null, null, null, stored, null, [], TerminalShellKind.Bash), { name: "ArgumentException", parameterName: "sessionId" });
    Expect.throwsMatching(() => new TerminalAttachment("s1", "s".repeat(16_777_217), String.empty, 0, size, String.empty, null, null, null, stored, null, [], TerminalShellKind.Bash), { name: "ArgumentException", parameterName: "snapshot" });
    Expect.throwsMatching(() => new TerminalAttachment("s1", String.empty, "p".repeat(1_048_577), 0, size, String.empty, null, null, null, stored, null, [], TerminalShellKind.Bash), { name: "ArgumentException", parameterName: "pending" });
    Expect.throwsMatching(() => new TerminalAttachment("s1", String.empty, String.empty, 0, size, "t".repeat(4_097), null, null, null, stored, null, [], TerminalShellKind.Bash), { name: "ArgumentException", parameterName: "title" });
  }

  @TestMethod
  public keepsItsOwnCopyOfTheCommands(): void {
    const commands: string[] = ["npm test"];
    const attachment: TerminalAttachment = new TerminalAttachment("s1", String.empty, String.empty, 0, new TerminalSize(80, 24), String.empty, null, null, null, new TerminalLineRange(0, 0),
      null, commands, TerminalShellKind.Bash);
    commands.push("ls");

    Expect.same(["npm test"], attachment.commands);
  }

  @TestMethod
  public refusesAStoredRangeThatEndsBeforeItStartsAtTheRangesFieldWhenItReadsOne(): void {
    const json: object = {
      sessionId: "s1", snapshot: String.empty, pending: String.empty, offset: 0, size: { cols: 80, rows: 24 }, title: String.empty, cwd: null, exit: null, windowsPty: null,
      stored: { start: 5, end: 4, dropped: 0 }, input: null, commands: [], shellKind: "Bash"
    };

    Expect.throwsMatching(() => TerminalAttachment.fromJson(json), { name: "JsonException", path: "$.stored.end" });
  }

  @TestMethod
  public refusesABlankCommandAndMoreCommandsThanAShellKeeps(): void {
    const size: TerminalSize = new TerminalSize(80, 24);
    const stored: TerminalLineRange = new TerminalLineRange(0, 0);
    const input: TerminalInputStart = new TerminalInputStart(0, 2);
    const most: readonly string[] = Array.from({ length: 200 }, (_, index) => `echo ${index}`);

    Assert.areEqual(200, new TerminalAttachment("s1", String.empty, String.empty, 0, size, String.empty, null, null, null, stored, input, most, TerminalShellKind.Bash).commands.length);
    Expect.throwsMatching(() => new TerminalAttachment("s1", String.empty, String.empty, 0, size, String.empty, null, null, null, stored, input, [...most, "ls"], TerminalShellKind.Bash), { name: "ArgumentException", parameterName: "commands" });
    Assert.throws(() => new TerminalAttachment("s1", String.empty, String.empty, 0, size, String.empty, null, null, null, stored, input, [" "], TerminalShellKind.Bash), ArgumentException);
    Assert.throws(() => new TerminalAttachment("s1", String.empty, String.empty, 0, size, String.empty, null, null, null, stored, input, ["c".repeat(4_097)], TerminalShellKind.Bash), ArgumentException);
    const json: object = {
      sessionId: "s1", snapshot: String.empty, pending: String.empty, offset: 0, size: { cols: 80, rows: 24 }, title: String.empty, cwd: null, exit: null, windowsPty: null,
      stored: { start: 0, end: 0, dropped: 0 }, input: null
    };
    Expect.throwsMatching(() => TerminalAttachment.fromJson(json), { name: "JsonException", path: "$.commands" });
    Expect.throwsMatching(() => TerminalAttachment.fromJson({ ...json, commands: ["ls", String.empty] }), { name: "JsonException", path: "$.commands.1" });
    Expect.throwsMatching(() => TerminalAttachment.fromJson({ ...json, commands: [...most, "ls"] }), { name: "JsonException", path: "$.commands" });
    Expect.throwsMatching(() => TerminalAttachment.fromJson({ ...json, input: { rowsAbove: -1, column: 0, rightPrompt: null }, commands: [] }), { name: "JsonException", path: "$.input.rowsAbove" });
  }

  @TestMethod
  public keepsItsOwnCopyOfTheCommandRowsAndRefusesMoreThanItsLimit(): void {
    const size: TerminalSize = new TerminalSize(80, 24);
    const stored: TerminalLineRange = new TerminalLineRange(0, 0);
    const row: TerminalCommandRow = new TerminalCommandRow(0, new TerminalCommandRecorded("s1", 0, "e1", false, ["outside"], 0));
    const rows: TerminalCommandRow[] = Array.from({ length: 64 }, () => row);
    const attachment: TerminalAttachment = new TerminalAttachment("s1", "", "", 0, size, "", null, null, null, stored, null, [], TerminalShellKind.Bash, rows);
    rows.push(row);

    Assert.areEqual(64, attachment.commandRows.length);
    Expect.throwsMatching(() => new TerminalAttachment("s1", "", "", 0, size, "", null, null, null, stored, null, [], TerminalShellKind.Bash, rows), { name: "ArgumentException", parameterName: "commandRows" });
    const json: object = {
      ...attachment.toJson(), commandRows: rows.map(t => t.toJson())
    };
    Expect.throwsMatching(() => TerminalAttachment.fromJson(json), { name: "JsonException", path: "$.commandRows" });
  }

  @TestMethod
  public refusesMissingCommandRowsOrARowItCannotReadAtTheRowsField(): void {
    const json: Record<string, unknown> = { ...new TerminalAttachment("s1", "", "", 0, new TerminalSize(80, 24), "", null, null, null, new TerminalLineRange(0, 0), null, [],
      TerminalShellKind.Bash).toJson() };

    Assert.areEqual(0, TerminalAttachment.fromJson(json).commandRows.length);
    Expect.throwsMatching(() => TerminalAttachment.fromJson({ ...json, commandRows: undefined }), { name: "JsonException", path: "$.commandRows" });
    Expect.throwsMatching(() => TerminalAttachment.fromJson({ ...json, commandRows: [{ rowsAbove: 0, recorded: {} }] }), { name: "JsonException", path: "$.commandRows.0.recorded.sessionId" });
    Expect.throwsMatching(() => TerminalAttachment.fromJson({ ...json, commandRows: [{ rowsAbove: -1, recorded: {} }] }), { name: "JsonException", path: "$.commandRows.0.rowsAbove" });
    Expect.throwsMatching(() => TerminalAttachment.fromJson({ ...json, commandRows: [{ rowsAbove: 1 }] }), { name: "JsonException", path: "$.commandRows.0.recorded" });
  }

  @TestMethod
  public refusesAShellKindItDoesntKnowOrNone(): void {
    const json: object = {
      sessionId: "s1", snapshot: String.empty, pending: String.empty, offset: 0, size: { cols: 80, rows: 24 }, title: String.empty, cwd: null, exit: null, windowsPty: null,
      stored: { start: 0, end: 0, dropped: 0 }, input: null, commands: [], commandRows: []
    };

    Assert.areEqual(TerminalShellKind.PowerShell, TerminalAttachment.fromJson({ ...json, shellKind: "PowerShell" }).shellKind);
    Expect.throwsMatching(() => TerminalAttachment.fromJson(json), { name: "JsonException", path: "$.shellKind" });
    Expect.throwsMatching(() => TerminalAttachment.fromJson({ ...json, shellKind: "Tcsh" }), { name: "JsonException", path: "$.shellKind" });
  }

  @TestMethod
  public namesTheNestedFieldItCannotRead(): void {
    Expect.throwsMatching(() => TerminalAttachment.fromJson({
        sessionId: "s1", snapshot: String.empty, pending: String.empty, offset: 0, size: { cols: 80, rows: 24 }, title: String.empty, cwd: null, exit: { exitCode: 0 }, windowsPty: null, input: null
      }), { name: "JsonException", path: "$.exit.endedBy" });
  }
}
