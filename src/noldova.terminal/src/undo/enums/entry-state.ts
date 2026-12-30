/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const EntryState = {
  Recording: "Recording",
  Undoable: "Undoable",
  NotUndoable: "NotUndoable",
  Undone: "Undone"
} as const;

export type EntryState = (typeof EntryState)[keyof typeof EntryState];
