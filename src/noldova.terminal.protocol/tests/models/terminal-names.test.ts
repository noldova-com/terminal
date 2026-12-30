/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalNames } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalNamesTests {
  @TestMethod
  public namesEachMethodOnTheWireAndListsThemAllInOrder(): void {
    Expect.same(TerminalNames.methods, [
      TerminalNames.shellsMethod, TerminalNames.openMethod, TerminalNames.closeMethod, TerminalNames.restartMethod, TerminalNames.elevateMethod,
      TerminalNames.sessionsMethod,
      TerminalNames.attachMethod, TerminalNames.inputMethod, TerminalNames.resizeMethod, TerminalNames.ackMethod, TerminalNames.visibilityMethod,
      TerminalNames.detachMethod, TerminalNames.linesMethod, TerminalNames.restoreMethod, TerminalNames.closeOwnerMethod, TerminalNames.launchMethod,
      TerminalNames.runMethod, TerminalNames.runOutputMethod, TerminalNames.windowStartedMethod, TerminalNames.showOwnerMethod,
      TerminalNames.renameMethod, TerminalNames.completeMethod, TerminalNames.findCommandsMethod, TerminalNames.describeMethod, TerminalNames.commandChangesMethod,
      TerminalNames.changeDiffMethod, TerminalNames.writeMethod, TerminalNames.undoMethod, TerminalNames.changeFolderMethod
    ]);
    Expect.same([
      "terminal.shells", "terminal.open", "terminal.close", "terminal.restart", "terminal.elevate", "terminal.sessions", "terminal.attach", "terminal.input",
      "terminal.resize", "terminal.ack", "terminal.visibility", "terminal.detach", "terminal.lines", "terminal.restore", "terminal.closeOwner",
      "terminal.launch", "terminal.run", "terminal.runOutput", "terminal.windowStarted", "terminal.showOwner", "terminal.rename",
      "terminal.complete", "terminal.findCommands", "terminal.describe", "terminal.commandChanges", "terminal.changeDiff",
      "terminal.write", "terminal.undo", "terminal.changeFolder"
    ], TerminalNames.methods);
  }

  @TestMethod
  public namesEachEventOnTheWireAndListsThemAllInOrder(): void {
    Expect.same(TerminalNames.events, [
      TerminalNames.outputEvent, TerminalNames.exitedEvent, TerminalNames.restartedEvent, TerminalNames.titleChangedEvent,
      TerminalNames.cwdChangedEvent, TerminalNames.detachedEvent, TerminalNames.closedEvent, TerminalNames.openedEvent,
      TerminalNames.launchCommandEndedEvent, TerminalNames.runOpenedEvent, TerminalNames.runEndedEvent, TerminalNames.renamedEvent,
      TerminalNames.movedEvent, TerminalNames.commandAddedEvent, TerminalNames.commandRecordedEvent, TerminalNames.commandStartedEvent, TerminalNames.outputStartedEvent,
      TerminalNames.outputPrintedEvent, TerminalNames.commandEndedEvent, TerminalNames.promptStartedEvent, TerminalNames.screenChangedEvent,
      TerminalNames.shellsChangedEvent
    ]);
    Expect.same([
      "terminal.output", "terminal.exited", "terminal.restarted", "terminal.titleChanged", "terminal.cwdChanged", "terminal.detached",
      "terminal.closed", "terminal.opened", "terminal.launchCommandEnded", "terminal.runOpened", "terminal.runEnded", "terminal.renamed",
      "terminal.moved", "terminal.commandAdded", "terminal.commandRecorded", "terminal.commandStarted", "terminal.outputStarted", "terminal.outputPrinted", "terminal.commandEnded",
      "terminal.promptStarted", "terminal.screenChanged", "terminal.shellsChanged"
    ], TerminalNames.events);
  }

  @TestMethod
  public namesTheViewOfOneTerminal(): void {
    Assert.areEqual("terminal.session", TerminalNames.sessionView);
  }

  @TestMethod
  public givesEveryMethodAndEventItsOwnName(): void {
    const names: readonly string[] = [...TerminalNames.methods, ...TerminalNames.events];

    Assert.areEqual(names.length, new Set(names).size);
  }
}
