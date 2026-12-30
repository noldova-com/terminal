/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { BigIntStats } from "node:fs";

import type { SnapshotChange } from "./snapshot-change.ts";

/** One file of an undo: where it is, the new content written beside it, and where the file as it was waits until all others are done. All stand in one folder. */
export class UndoStep {
  public readonly change: SnapshotChange;
  public readonly target: string;
  public readonly beside: string;
  public readonly aside: string;
  /** Where the way back puts the file it finds, to look at it before anything else takes its place. */
  public readonly back: string;
  /** Where a file the command made waits for the trash; null for any other. */
  public readonly stored: string | null;
  /** The number of the new file, by which it's known again. */
  public besideId: bigint | null = null;
  /** Undo wrote or moved something for this file, so there may be something to put back. */
  public hasBegun: boolean = false;
  /** Where the file as it was is now; null while it's still in its place. */
  public displaced: string | null = null;
  /** The displaced file as it was when its bytes were compared. */
  public seen: BigIntStats | null = null;

  public constructor(change: SnapshotChange, target: string, beside: string, aside: string, back: string, stored: string | null) {
    this.change = change;
    this.target = target;
    this.beside = beside;
    this.aside = aside;
    this.back = back;
    this.stored = stored;
  }
}
