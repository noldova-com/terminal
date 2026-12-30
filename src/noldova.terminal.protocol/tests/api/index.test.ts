/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import * as api from "@noldova/terminal.protocol";

@TestClass
export class TerminalProtocolApiTests {
  @TestMethod
  public exportsTheCompleteCatalog(): void {
    const exportNames: readonly string[] = [
      "ArgumentProblem", "ArgumentValidator", "EndedBy", "PackageCopiesException", "ProtocolReader", "Resources", "RuntimeTerminalOwners", "TerminalAckParams",
      "TerminalAttachment", "TerminalChangeDiff", "TerminalChangeDiffParams", "TerminalChangedPath", "TerminalChangeFolderParams", "TerminalCommandAdded", "TerminalCommandChanges", "TerminalCommandDescription", "TerminalCommandDescriptions",
      "TerminalCommandPlace", "TerminalCommandRecorded", "TerminalCommandReference", "TerminalCommandRow", "TerminalCommandStep", "TerminalCommandEnded", "TerminalCommandStart", "TerminalCommandStarted", "TerminalCompleteParams", "TerminalCompletion", "TerminalCompletionItem",
      "TerminalCompletionKind", "TerminalCwd", "TerminalDescribeParams", "TerminalExit", "TerminalExited", "TerminalFindCommandsParams", "TerminalFolderChanged", "TerminalInputEdge", "TerminalInputMark",
      "TerminalInputParams", "TerminalInputPart", "TerminalInputStart", "TerminalLaunchParams", "TerminalLaunched", "TerminalLine", "TerminalLinePage", "TerminalLineRange",
      "TerminalLinesParams", "TerminalMissingCommands", "TerminalName", "TerminalNames", "TerminalOpenParams", "TerminalOutput", "TerminalOwnerReference",
      "TerminalPaneReference", "TerminalPathChange", "TerminalPathGroup", "TerminalProtocolException", "TerminalReference", "TerminalResizeParams", "TerminalRestartParams", "TerminalRestoreParams",
      "TerminalRunBusy", "TerminalRunEnded", "TerminalRunEndedBy", "TerminalRunOutcome", "TerminalRunOutput", "TerminalRunOutputParams", "TerminalRunParams",
      "TerminalRunResult", "TerminalScreen", "TerminalSessions", "TerminalShell", "TerminalShellKind", "TerminalShells", "TerminalShowOwnerParams", "TerminalSize",
      "TerminalSummary", "TerminalTextRun", "TerminalTextStyle", "TerminalTitle", "TerminalUndoResult", "TerminalVisibilityParams", "TerminalWriteParams", "WindowsPty"
    ];

    Assert.areEqual([...exportNames].sort().join(","), Object.keys(api).sort().join(","));
  }
}
