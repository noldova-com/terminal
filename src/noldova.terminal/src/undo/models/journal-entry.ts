/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { EntryKind } from "../enums/entry-kind.ts";
import { EntryState } from "../enums/entry-state.ts";
import type { NotUndoableReason } from "../enums/not-undoable-reason.ts";
import type { IChangedPath } from "../interfaces/i-changed-path.ts";
import type { IJournalEntry } from "../interfaces/i-journal-entry.ts";

export class JournalEntry implements IJournalEntry {
  public readonly id: string;
  public readonly kind: EntryKind;
  public readonly label: string;
  public readonly folders: readonly string[];
  public readonly startedAt: string;
  public readonly endedAt: string | null;
  public readonly state: EntryState;
  public readonly reasons: readonly NotUndoableReason[];
  public readonly changes: readonly IChangedPath[];
  public readonly source: string;

  public constructor(id: string, kind: EntryKind, label: string, folders: readonly string[], startedAt: string, endedAt: string | null,
    state: EntryState, reasons: readonly NotUndoableReason[], changes: readonly IChangedPath[], source: string) {
    this.id = id;
    this.kind = kind;
    this.label = label;
    this.folders = folders;
    this.startedAt = startedAt;
    this.endedAt = endedAt;
    this.state = state;
    this.reasons = reasons;
    this.changes = changes;
    this.source = source;
  }

  public ended(endedAt: string, state: EntryState, reasons: readonly NotUndoableReason[], changes: readonly IChangedPath[]): JournalEntry {
    return new JournalEntry(this.id, this.kind, this.label, this.folders, this.startedAt, endedAt, state, reasons, changes, this.source);
  }

  public becameNotUndoable(reason: NotUndoableReason): JournalEntry {
    return new JournalEntry(this.id, this.kind, this.label, this.folders, this.startedAt, this.endedAt, EntryState.NotUndoable, [reason],
      this.changes, this.source);
  }

  public named(label: string): JournalEntry {
    return new JournalEntry(this.id, this.kind, label, this.folders, this.startedAt, this.endedAt, this.state, this.reasons, this.changes, this.source);
  }

  public inState(state: EntryState): JournalEntry {
    return new JournalEntry(this.id, this.kind, this.label, this.folders, this.startedAt, this.endedAt, state, this.reasons, this.changes, this.source);
  }
}
