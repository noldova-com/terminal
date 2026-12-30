/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonValue } from "@noldova/context.json";
import { TerminalCommandRecorded, TerminalNames, TerminalUndoResult } from "@noldova/terminal.protocol";
import { describe, expect, it } from "vitest";

import { UndoOutcome } from "../../../src/app/models/undo-outcome.ts";
import { CommandUndo } from "../../../src/app/services/command-undo.ts";

class UndoBench {
  public readonly sent: [string, JsonValue][] = [];
  public readonly recorded: TerminalCommandRecorded = new TerminalCommandRecorded("s1", 8, "e1", true, [], 3);
  private readonly reply: JsonValue;

  public constructor(reply: JsonValue) {
    this.reply = reply;
  }

  public undoAsync(): Promise<UndoOutcome> {
    return CommandUndo.undoAsync(async (method, parameters) => {
      this.sent.push([method, parameters]);
      return this.reply;
    }, this.recorded, "/work");
  }
}

describe("CommandUndo", () => {
  it("asks the runtime to undo the command's entry, and says how many files it put back, the left-out ones too", async () => {
    const bench: UndoBench = new UndoBench(new TerminalUndoResult("e1", true, null, ["/work/a.txt", "/work/b.txt"], 22).toJson());

    const outcome: UndoOutcome = await bench.undoAsync();

    expect(bench.sent).toEqual([[TerminalNames.undoMethod, { sessionId: "s1", entryId: "e1" }]]);
    expect(outcome).toEqual(new UndoOutcome("Undid the changes to 24 files.", [], 0, true));
    expect((await new UndoBench(new TerminalUndoResult("e1", true, null, ["/work/a.txt"], 0).toJson()).undoAsync()).text)
      .toBe("Undid the changes to 1 file.");
  });

  it("names the files a stale or unwritable undo refuses on, inside the folder, with how many more there are", async () => {
    const stale: UndoOutcome = await new UndoBench(new TerminalUndoResult("e1", false, "Stale", ["/work/src/a.txt", "/elsewhere/b.txt"], 3).toJson())
      .undoAsync();
    const unwritable: UndoOutcome = await new UndoBench(new TerminalUndoResult("e1", false, "Unwritable", ["/work/locked.db"], 0).toJson()).undoAsync();

    expect(stale).toEqual(new UndoOutcome("These files changed after the command, so it can't be undone:", ["src/a.txt", "/elsewhere/b.txt"], 3, false));
    expect(unwritable).toEqual(new UndoOutcome("These files can't be written, so nothing was undone:", ["locked.db"], 0, false));
  });

  it("says it's undone, and names what is left beside the files", async () => {
    const outcome: UndoOutcome = await new UndoBench(new TerminalUndoResult("e1", true, null, ["/work/a.txt"], 0, ["/work/kept-by-undo-a.txt"], ["/work/b.txt"], 2).toJson()).undoAsync();

    expect(outcome).toEqual(new UndoOutcome("Undid the changes to 1 file.", [], 0, true, ["kept-by-undo-a.txt"], ["b.txt"], 2));
  });

  it("gives the reason for each other refusal, says a command that can't be undone changed nothing, and says the changes are no longer kept when the runtime keeps none or gives a reason it has no words for", async () => {
    const texts: string[] = [];
    for (const refusal of ["NewerEntry", "AlreadyUndone", "Recording", "NotUndoable", "Unknown", "constructor"])
      texts.push((await new UndoBench(new TerminalUndoResult("e1", false, refusal, ["/work/a.txt"], 0).toJson()).undoAsync()).text);
    const none: UndoOutcome = await new UndoBench(null).undoAsync();

    expect(texts).toEqual(["A newer command changed files in this folder. Undo that one first.", "Already undone.",
      "Wait for the command to finish, then undo it.", "This command's changes can't be undone. Nothing was changed.",
      "This command's changes are no longer kept, so it can't be undone.", "This command's changes are no longer kept, so it can't be undone."]);
    expect(none).toEqual(new UndoOutcome("This command's changes are no longer kept, so it can't be undone.", [], 0, false));
  });
});
