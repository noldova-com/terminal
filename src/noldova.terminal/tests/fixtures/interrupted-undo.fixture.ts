/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

// A program of its own, so it can be ended for good in the middle of an undo: `node interrupted-undo.fixture.ts <root> <Ended|DiskFull|NoRoomForNames> <step>`.
// It makes a folder, changes it as a command would, and undoes that. Before the given file operation of the undo it kills itself, or the disk has no room from
// there on. It prints how many operations the undo did and what the undo answered.
import "@noldova/context.core";

import { promises as files } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

import type { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import { InterruptedUndo } from "./interrupted-undo.ts";

type Operation = (...values: readonly unknown[]) => Promise<unknown>;

const [root, interruption, step] = process.argv.slice(2);
if (Object.isUndefined(root) || Object.isUndefined(step))
  throw new Error("The folder, the interruption and the step are missing.");
const folder: string = InterruptedUndo.folderOf(root);
let isArmed: boolean = false;
let count: number = 0;

function interrupted(operation: Operation, takesSpace: boolean): Operation {
  return function (this: unknown, ...values: readonly unknown[]): Promise<unknown> {
    if (isArmed && (interruption === InterruptedUndo.ended || takesSpace) && ++count >= Number(step)) {
      if (interruption === InterruptedUndo.ended)
        process.kill(process.pid, "SIGKILL");
      return Promise.reject(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }));
    }
    return operation.apply(this, [...values]);
  };
}

await InterruptedUndo.writeAsync(folder, InterruptedUndo.before);
const probe = await files.open(path.join(root, "probe"), "w");
const handles = Object.getPrototypeOf(probe) as { write: Operation };
await probe.close();
handles.write = interrupted(handles.write, true);
const operations = files as unknown as Record<string, Operation>;
for (const [name, takesSpace] of [["chmod", false], ["copyFile", true], ["link", interruption === InterruptedUndo.noRoomForNames], ["mkdir", true], ["open", false], ["rename", false], ["rm", false]] as const)
  operations[name] = interrupted(operations[name]!, takesSpace);
syncBuiltinESMExports();

const journal: SnapshotJournal = InterruptedUndo.journalIn(root);
await journal.openAsync();
await journal.prepareAsync(folder);
const id: string = await journal.beginAsync("terminal", folder, "a command", Date.now() - 60_000);
await files.rm(path.join(folder, "deleted.txt"));
await InterruptedUndo.writeAsync(folder, InterruptedUndo.after);
const entry = await journal.endAsync(id);
if (entry.state !== "Undoable")
  throw new Error(`The command can't be undone: ${entry.reasons.join(", ")}`);
isArmed = true;
const { undone } = await journal.undoAsync(id, entry.endedAt);
isArmed = false;
await journal.closeAsync();
process.stdout.write(JSON.stringify({ count, isUndone: undone }));
