/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { PathChange } from "../../src/undo/enums/path-change.ts";
import { BaselineEntry } from "../../src/undo/models/baseline-entry.ts";
import { BaselineRefresh } from "../../src/undo/models/baseline-refresh.ts";
import { ChangedPath } from "../../src/undo/models/changed-path.ts";
import { FileFingerprint } from "../../src/undo/models/file-fingerprint.ts";
import { SnapshotBlob } from "../../src/undo/models/snapshot-blob.ts";
import { SnapshotChange } from "../../src/undo/models/snapshot-change.ts";
import { SnapshotRecording } from "../../src/undo/models/snapshot-recording.ts";

function refreshOf(...changes: readonly [string, PathChange][]): BaselineRefresh {
  const refresh: BaselineRefresh = new BaselineRefresh([], false);
  refresh.tooLargeChanges.push(...changes.map(([path, change]) => new ChangedPath(path, change)));
  return refresh;
}

function entryAt(offset: number): BaselineEntry {
  return new BaselineEntry(new FileFingerprint(1n, 1n, 1n, 0o644), new SnapshotBlob(offset, 1), 0n);
}

describe("SnapshotRecording", () => {
  it("joins a file too large to keep that changes twice in one command as git would list it once", () => {
    const recording: SnapshotRecording = new SnapshotRecording();

    recording.addRefresh(refreshOf(["gone", PathChange.Created], ["kept", PathChange.Created], ["back", PathChange.Deleted], ["edited", PathChange.Modified],
      ["removed", PathChange.Modified]));
    recording.addRefresh(refreshOf(["gone", PathChange.Deleted], ["kept", PathChange.Modified], ["back", PathChange.Created], ["edited", PathChange.Modified],
      ["removed", PathChange.Deleted]));

    assert.deepEqual(recording.omissions.tooLargeChanges.map(t => [t.path, t.change]), [["kept", PathChange.Created], ["back", PathChange.Modified],
      ["edited", PathChange.Modified], ["removed", PathChange.Deleted]]);
  });

  it("keeps the blobs of what a file held before and after, and none for a side it didn't have", () => {
    const recording: SnapshotRecording = new SnapshotRecording();

    recording.add([new SnapshotChange("created", null, entryAt(1)), new SnapshotChange("deleted", entryAt(2), null),
      new SnapshotChange("modified", entryAt(3), entryAt(4))]);

    assert.deepEqual(recording.keptBlobs().map(t => t.offset), [1, 2, 3, 4]);
  });
});
