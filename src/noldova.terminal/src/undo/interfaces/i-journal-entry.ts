/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { EntryKind } from "../enums/entry-kind.ts";
import type { EntryState } from "../enums/entry-state.ts";
import type { NotUndoableReason } from "../enums/not-undoable-reason.ts";
import type { IChangedPath } from "./i-changed-path.ts";

export interface IJournalEntry {
  readonly id: string;
  readonly kind: EntryKind;
  readonly label: string;
  readonly folders: readonly string[];
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly state: EntryState;
  readonly reasons: readonly NotUndoableReason[];
  readonly changes: readonly IChangedPath[];
  readonly source: string;
}
