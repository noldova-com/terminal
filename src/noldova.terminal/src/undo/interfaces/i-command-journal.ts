/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { PathContents } from "../models/path-contents.ts";
import type { SnapshotOmissions } from "../models/snapshot-omissions.ts";
import type { IJournalEntry } from "./i-journal-entry.ts";
import type { IUndoResult } from "./i-undo-result.ts";

/** What commands changed and how it's undone, whoever keeps it. */
export interface ICommandJournal {
  /** Makes a folder ready, before a command runs in it. */
  prepareAsync(folder: string): Promise<void>;
  catchUpAsync(folder: string): Promise<void>;
  leaveAsync(folder: string): Promise<void>;
  /** `source` is the terminal the command runs in. The text of a hidden command is never written to disk. */
  beginAsync(source: string, folder: string, label: string, enteredAt: number, startedAt?: number, isHidden?: boolean): Promise<string>;
  endAsync(token: string): Promise<IJournalEntry>;
  nameAsync(id: string, label: string): Promise<void>;
  /** The newest first, those from before a restart too. */
  listAsync(): Promise<readonly IJournalEntry[]>;
  undoAsync(id: string, basedOn: string | null): Promise<IUndoResult>;
  contentsAsync(id: string, absolutePath: string, maximumBytes: number): Promise<PathContents | null>;
  omissionsOf(id: string): SnapshotOmissions | null;
  onChanged(listener: (entry: IJournalEntry) => void): () => void;
  /** Forgets what is over the limits, after these changed. */
  limitAsync(): Promise<void>;
  /** Forgets every command and removes what was kept of them, but for those that run. */
  clearAsync(): Promise<void>;
  closeAsync(): Promise<void>;
}
