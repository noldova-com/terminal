/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export interface ITerminalPrompt {
  readonly isIdle: boolean;
  readonly cwd: string | null;
  readonly promptOffset: number | null;
  readonly isAwaitingSecret: boolean;
  readonly inputCount: number;
  /** Goes up with every close, restart and reopening of the shell, so that input meant for an earlier one is told apart. */
  readonly inputPeriod: number;

  equals(other: ITerminalPrompt): boolean;
}
