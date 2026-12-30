/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const NotUndoableReason = {
  MayHaveReachedNetwork: "MayHaveReachedNetwork",
  UsedNetwork: "UsedNetwork",
  OutsideFolder: "OutsideFolder",
  IgnoredFiles: "IgnoredFiles",
  FolderNotRecorded: "FolderNotRecorded",
  FolderTooLarge: "FolderTooLarge",
  FileTooLarge: "FileTooLarge",
  UnreadableFiles: "UnreadableFiles",
  Links: "Links",
  EventsLost: "EventsLost",
  SnapshotNotReady: "SnapshotNotReady",
  NotKept: "NotKept",
  /** It could be undone, but its copies are gone: they were too old or too many, or undo was switched off. */
  Forgotten: "Forgotten",
  DiskFull: "DiskFull",
  OtherShellWrote: "OtherShellWrote",
  ChangedJustBefore: "ChangedJustBefore",
  OwnershipOrAcl: "OwnershipOrAcl",
  Elevated: "Elevated",
  NoTrash: "NoTrash",
  Remote: "Remote"
} as const;

export type NotUndoableReason = (typeof NotUndoableReason)[keyof typeof NotUndoableReason];
