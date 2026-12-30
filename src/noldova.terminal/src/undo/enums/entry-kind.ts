/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const EntryKind = {
  Snapshot: "Snapshot",
  Operations: "Operations"
} as const;

export type EntryKind = (typeof EntryKind)[keyof typeof EntryKind];
