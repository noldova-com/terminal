/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const TerminalCommandStep = {
  Start: "Start",
  End: "End"
} as const;

export type TerminalCommandStep = (typeof TerminalCommandStep)[keyof typeof TerminalCommandStep];
