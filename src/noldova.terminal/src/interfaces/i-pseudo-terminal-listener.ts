/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export interface IPseudoTerminalListener {
  onData(data: string): void;

  onExit(exitCode: number | null): void;

  onEndFailed(error: unknown): void;

  onResizeUnasked?(): void;

  onReleasingKeys?(): void;
}
