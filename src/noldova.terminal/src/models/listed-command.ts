/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** A command as the Commands panel shows it. `line` counts as the stored lines do. */
export type ListedCommand = {
  readonly commandId: number;
  readonly line: number;
  readonly text: string | null;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly isRunning: boolean;
  readonly exitCode: number | null;
};
