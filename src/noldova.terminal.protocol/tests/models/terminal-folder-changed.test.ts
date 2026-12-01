/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalFolderChanged, TerminalRunOutcome } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalFolderChangedTests {
  @TestMethod
  public writesAndReadsAReportedFolderAFolderNotChangedAndAShellThatReportsNone(): void {
    for (const json of [{ cwd: "/work/my app", followsFolders: true, notTyped: null }, { cwd: null, followsFolders: true, notTyped: null },
      { cwd: null, followsFolders: false, notTyped: null }, { cwd: null, followsFolders: true, notTyped: "Busy" }, { cwd: null, followsFolders: true, notTyped: "Input" }])
      Expect.same(json, TerminalFolderChanged.fromJson(json).toJson());
    Expect.same(["C:\\Work", true], [new TerminalFolderChanged("C:\\Work", true).cwd, new TerminalFolderChanged(null, true).followsFolders]);
  }

  @TestMethod
  public refusesAFolderForAShellThatReportsNoneABlankFolderAndAMissingOrUnknownField(): void {
    Expect.throwsMatching(() => new TerminalFolderChanged("/work", false), {
      name: "ArgumentException", parameterName: "cwd", message: "The value must give no cwd when followsFolders is false. (Parameter 'cwd')" });
    Expect.throwsMatching(() => new TerminalFolderChanged(" ", true), { name: "ArgumentException", parameterName: "cwd" });
    Expect.throwsMatching(() => TerminalFolderChanged.fromJson({ cwd: "/work", followsFolders: false }), { name: "JsonException", path: "$.cwd" });
    Expect.throwsMatching(() => TerminalFolderChanged.fromJson({ cwd: null }), { name: "JsonException", path: "$.followsFolders" });
    Expect.throwsMatching(() => TerminalFolderChanged.fromJson({ cwd: null, followsFolders: true, sessionId: "s1" }), { name: "JsonException", path: "$.sessionId" });
    Assert.isNull(TerminalFolderChanged.fromJson({ cwd: null, followsFolders: true }).cwd);
  }

  @TestMethod
  public readsAnAnswerWithoutNotTypedAsTypedAndRefusesAnotherOutcomeOrOneWithAFolderOrAShellThatReportsNone(): void {
    Expect.same([null, null], [TerminalFolderChanged.fromJson({ cwd: "/work", followsFolders: true }).notTyped, new TerminalFolderChanged(null, true).notTyped]);
    Expect.throwsMatching(() => new TerminalFolderChanged(null, true, TerminalRunOutcome.Typed), { name: "ArgumentException", parameterName: "notTyped" });
    Expect.throwsMatching(() => new TerminalFolderChanged("/work", true, TerminalRunOutcome.Busy), {
      name: "ArgumentException", parameterName: "notTyped", message: "The value must give no cwd, and followsFolders true, when it gives notTyped. (Parameter 'notTyped')" });
    Expect.throwsMatching(() => new TerminalFolderChanged(null, false, TerminalRunOutcome.Input), { name: "ArgumentException", parameterName: "notTyped" });
    Expect.throwsMatching(() => TerminalFolderChanged.fromJson({ cwd: null, followsFolders: true, notTyped: "Ended" }), { name: "JsonException", path: "$.notTyped" });
  }
}
