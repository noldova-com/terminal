/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { FolderSnapshot } from "../services/folder-snapshot.ts";
import type { FolderPlace } from "./folder-place.ts";
import type { JournalEntry } from "./journal-entry.ts";
import type { NotUndoableReason } from "../enums/not-undoable-reason.ts";
import type { SnapshotBlob } from "./snapshot-blob.ts";
import type { SnapshotChange } from "./snapshot-change.ts";
import { SnapshotOmissions } from "./snapshot-omissions.ts";
import { SnapshotRecording } from "./snapshot-recording.ts";

export class JournalRecord {
  public readonly folder: string;
  /** Which folder that was; null for a command recorded before this was kept, which can't be undone. */
  public place: FolderPlace | null = null;
  /** The folder's copy while the command runs. */
  public snapshot: FolderSnapshot | null;
  public entry: JournalEntry;
  /** What the files held, in the entry's own pack. */
  public changes: readonly SnapshotChange[] = [];
  public omissions: SnapshotOmissions = SnapshotOmissions.none;
  /** It was recorded before the app started. */
  public isFromBefore: boolean = false;
  /** An undo began, and nothing tells yet that it ended. */
  public isUndoing: boolean = false;
  /** Something of an undo is still beside the files, for the next undo or the next start to end. */
  public hasLeftover: boolean = false;
  /** The history's period in which the command ended; null for one kept before there were periods. */
  public period: string | null = null;
  /** The command was typed with a space before it, so its text stays off the disk. */
  public isHidden: boolean = false;
  public readonly recording: SnapshotRecording = new SnapshotRecording();
  public begun: Promise<NotUndoableReason | null> = Promise.resolve(null);
  public isOverlapped: boolean = false;

  public constructor(folder: string, snapshot: FolderSnapshot | null, entry: JournalEntry) {
    this.folder = folder;
    this.snapshot = snapshot;
    this.entry = entry;
  }

  /** A command that changed nothing has nothing to keep. */
  public get isKept(): boolean {
    return this.changes.length > 0 || this.entry.changes.length > 0;
  }

  /** A file of its own after the command shares its content with the person's file, so only what was before takes space. */
  public get bytes(): number {
    return this.ownFileBytes + JournalRecord.blobsOf(this.changes).filter(t => Object.isNull(t.file)).reduce((sum, t) => sum + t.length, 0);
  }

  /** What the files of its own take at most: less, or nothing, while the person's files still share it. */
  public get ownFileBytes(): number {
    const before: ReadonlySet<SnapshotBlob> = new Set<SnapshotBlob>(this.changes.flatMap(t => t.before?.blob ?? []));
    return [...before].filter(t => !Object.isNull(t.file)).reduce((sum, t) => sum + t.length, 0);
  }

  public static blobsOf(changes: readonly SnapshotChange[]): readonly SnapshotBlob[] {
    return [...new Set<SnapshotBlob>(changes.flatMap(t => [t.before, t.after]).flatMap(t => Object.isNull(t) ? [] : [t.blob]))];
  }
}
