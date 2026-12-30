/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const BroadcastScope = {
  Group: "Group",
  All: "All"
} as const;

export type BroadcastScope = (typeof BroadcastScope)[keyof typeof BroadcastScope];
