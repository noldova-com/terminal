/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const ShellState = {
  /** Its start was asked for, and no terminal host said yet that it has it. */
  Pending: "Pending",
  /** A terminal host has it, or had it when it was last asked. */
  Living: "Living",
  /** It surely runs no more, or never outlives the app. What is kept of it belongs to its terminal. */
  Over: "Over"
} as const;

export type ShellState = (typeof ShellState)[keyof typeof ShellState];
