/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonValue } from "@noldova/context.json";
import { TerminalCommandReference, TerminalNames, TerminalUndoResult, type TerminalCommandRecorded } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { UndoOutcome } from "../models/undo-outcome.ts";
import { CommandChanges } from "./command-changes.ts";

export class CommandUndo {
  public static async undoAsync(request: (method: string, parameters: JsonValue) => Promise<JsonValue>, recorded: TerminalCommandRecorded,
    folder: string): Promise<UndoOutcome> {
    const reply: JsonValue = await request(TerminalNames.undoMethod, new TerminalCommandReference(recorded.sessionId, recorded.entryId).toJson());
    if (Object.isNull(reply))
      return new UndoOutcome(Resources.notKeptRefusal, [], 0, false);
    const result: TerminalUndoResult = TerminalUndoResult.fromJson(reply);
    const [paths, kept, unfinished]: readonly (readonly string[])[] = [result.paths, result.keptPaths, result.unfinishedPaths].map(t => t.map(path => CommandChanges.relativeOf(folder, path)));
    if (result.isUndone)
      return new UndoOutcome(Resources.formatUndone(result.paths.length + result.cutPaths), [], 0, true, kept, unfinished, result.cutLeftPaths);
    const text: string | undefined = Resources.refusals.get(result.refusal);
    if (Object.isUndefined(text))
      return new UndoOutcome(Resources.notKeptRefusal, [], 0, false);
    return new UndoOutcome(text, paths!, result.cutPaths, false, kept, unfinished, result.cutLeftPaths);
  }
}
