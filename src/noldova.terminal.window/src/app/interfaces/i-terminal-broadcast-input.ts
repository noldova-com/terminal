/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export interface ITerminalBroadcastInput {
  /** Enters a line from another terminal, never after `until`, in milliseconds since 1970, and tells whether the terminal took it. */
  enterLineAsync(text: string, end: string, until: number): Promise<boolean>;
}
