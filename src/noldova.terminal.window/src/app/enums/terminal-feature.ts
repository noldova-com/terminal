/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const TerminalFeature = {
  Find: "Find",
  Commands: "Commands",
  Splits: "Splits",
  Broadcast: "Broadcast",
  Elevation: "Elevation",
  Undo: "Undo",
  Machines: "Machines",
  Notices: "Notices",
  LocalAi: "LocalAi"
} as const;

export type TerminalFeature = typeof TerminalFeature[keyof typeof TerminalFeature];
