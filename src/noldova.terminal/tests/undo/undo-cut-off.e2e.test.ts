/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";

import { InterruptedUndo, type UndoLeftover } from "../fixtures/interrupted-undo.ts";

const roots: string[] = [];

async function runAsync(interruption: string, step: number): Promise<UndoLeftover> {
  const root: string = await realpath(await mkdtemp(path.join(tmpdir(), "terminal-cut-")));
  roots.push(root);
  return await InterruptedUndo.runAsync(root, interruption, step);
}

/** Cuts an undo off at each of its operations in turn. */
async function runEachAsync(interruption: string): Promise<readonly UndoLeftover[]> {
  const whole: UndoLeftover = await runAsync(interruption, Number.MAX_SAFE_INTEGER);
  assert.deepEqual([whole.answer?.isUndone, whole.problems], [true, []]);
  const steps: number = whole.answer!.count;
  assert.ok(steps > 5, `The undo did only ${steps} operations.`);
  const left: UndoLeftover[] = [];
  for (let step: number = 1; step <= steps; step += 4)
    left.push(...await Promise.all([0, 1, 2, 3].filter(t => step + t <= steps).map(t => runAsync(interruption, step + t))));
  return left;
}

afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe("An undo that is cut off", () => {
  it("loses no file, leaves none half written and is ended by the next start, whichever operation the app is killed before", async () => {
    const left: readonly UndoLeftover[] = await runEachAsync(InterruptedUndo.ended);

    // The folder's own upkeep can take a few operations fewer than in the whole run, so the last ones can come after the end.
    assert.ok(left.every(t => Object.isNull(t.answer) || t.answer.isUndone) && left.filter(t => Object.isNull(t.answer)).length > 20);
    assert.deepEqual(left.map(t => t.problems), left.map(() => []));
  });

  it("loses no file, leaves none half written, and is ended by the next start, whichever write the disk is full at", async () => {
    const left: readonly UndoLeftover[] = await runEachAsync(InterruptedUndo.diskFull);

    assert.deepEqual(left.map(t => t.problems), left.map(() => []));
  });

  it("leaves the folder as the command left it, unless it says it's undone, whichever write the disk is full at", async () => {
    const left: readonly UndoLeftover[] = await runEachAsync(InterruptedUndo.diskFull);

    // Once the files are back, only the app's own copies still need room.
    assert.deepEqual(left.map(t => t.isAsAfter), left.map(t => t.answer?.isUndone === false));
    assert.ok(left.filter(t => t.isAsAfter).length > 5);
  });

  it("loses no file and is ended by the next start when a full disk gives no names either, also after files were moved", async () => {
    const left: readonly UndoLeftover[] = await runEachAsync(InterruptedUndo.noRoomForNames);

    assert.deepEqual(left.map(t => t.problems), left.map(() => []));
    // Some of them stopped with a file under the name undo gave it.
    assert.ok(left.some(t => t.answer?.isUndone === false && !t.isAsAfter));
  });
});
