/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const CommandPromptPhase = {
  Fresh: "Fresh",
  Known: "Known",
  Entered: "Entered",
  Running: "Running",
  Unknown: "Unknown"
} as const;

export type CommandPromptPhase = (typeof CommandPromptPhase)[keyof typeof CommandPromptPhase];
