/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { NotUndoableReason } from "../enums/not-undoable-reason.ts";
import type { SnapshotChange } from "./snapshot-change.ts";
import { SnapshotOmissions } from "./snapshot-omissions.ts";

export class SnapshotEnd {
  public readonly changes: readonly SnapshotChange[];
  public readonly reasons: readonly NotUndoableReason[];
  public readonly omissions: SnapshotOmissions;

  public constructor(changes: readonly SnapshotChange[], reasons: readonly NotUndoableReason[], omissions: SnapshotOmissions = SnapshotOmissions.none) {
    this.changes = changes;
    this.reasons = reasons;
    this.omissions = omissions;
  }
}
