/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const UndoRefusal = {
  Stale: "Stale",
  NewerEntry: "NewerEntry",
  NotUndoable: "NotUndoable",
  Recording: "Recording",
  AlreadyUndone: "AlreadyUndone",
  Unwritable: "Unwritable",
  Unfinished: "Unfinished",
  OtherFolder: "OtherFolder",
  /** A command that may be a newer one couldn't be read at this start. */
  Unread: "Unread",
  Unknown: "Unknown"
} as const;

export type UndoRefusal = (typeof UndoRefusal)[keyof typeof UndoRefusal];
