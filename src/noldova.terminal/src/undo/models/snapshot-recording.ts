/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { PathChange } from "../enums/path-change.ts";
import type { BaselineRefresh } from "./baseline-refresh.ts";
import { ChangedPath } from "./changed-path.ts";
import type { SnapshotBlob } from "./snapshot-blob.ts";
import { SnapshotChange } from "./snapshot-change.ts";
import { SnapshotOmissions } from "./snapshot-omissions.ts";

export class SnapshotRecording {
  public isSkipped: boolean = false;
  public isLost: boolean = false;
  public readonly unreadablePaths: Set<string> = new Set<string>();
  public readonly linkPaths: Set<string> = new Set<string>();
  private readonly found: Map<string, SnapshotChange> = new Map<string, SnapshotChange>();
  private readonly tooLarge: Map<string, ChangedPath> = new Map<string, ChangedPath>();

  public get changes(): readonly SnapshotChange[] {
    return [...this.found.values()].filter(t => !Object.isNull(t.before) || !Object.isNull(t.after));
  }

  public get omissions(): SnapshotOmissions {
    return new SnapshotOmissions([...this.tooLarge.values()], [...this.unreadablePaths], [...this.linkPaths]);
  }

  public add(changes: readonly SnapshotChange[]): void {
    for (const change of changes) {
      const first: SnapshotChange | undefined = this.found.get(change.path);
      this.found.set(change.path, Object.isUndefined(first) ? change : new SnapshotChange(change.path, first.before, change.after));
    }
  }

  public addRefresh(refresh: BaselineRefresh): void {
    this.add(refresh.changes);
    this.isSkipped ||= refresh.skippedPaths.length > 0;
    for (const path of refresh.unreadablePaths)
      this.unreadablePaths.add(path);
    for (const path of refresh.linkPaths)
      this.linkPaths.add(path);
    for (const change of refresh.tooLargeChanges) {
      const first: PathChange | null = this.tooLarge.get(change.path)?.change ?? null;
      const joined: PathChange | null = SnapshotRecording.join(first, change.change);
      if (Object.isNull(joined))
        this.tooLarge.delete(change.path);
      else
        this.tooLarge.set(change.path, new ChangedPath(change.path, joined));
    }
  }

  public keptBlobs(): readonly SnapshotBlob[] {
    const blobs: SnapshotBlob[] = [];
    for (const change of this.found.values()) {
      if (!Object.isNull(change.before))
        blobs.push(change.before.blob);
      if (!Object.isNull(change.after))
        blobs.push(change.after.blob);
    }
    return blobs;
  }

  public lose(): void {
    this.isLost = true;
    this.found.clear();
    this.tooLarge.clear();
  }

  private static join(first: PathChange | null, latest: PathChange): PathChange | null {
    if (first === PathChange.Created)
      return latest === PathChange.Deleted ? null : PathChange.Created;
    if (first === PathChange.Deleted && latest === PathChange.Created)
      return PathChange.Modified;
    return Object.isNull(first) || latest === PathChange.Deleted ? latest : first;
  }
}
