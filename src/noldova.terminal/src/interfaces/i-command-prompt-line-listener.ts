/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalInputStart } from "@noldova/terminal.protocol";

export interface ICommandPromptLineListener {
  onFound(start: TerminalInputStart): void;

  onEnding(): void;

  /** Called as the line is entered. What it returns takes the line once it is read. */
  onEntering(): (command: string) => void;

  onFailed(message: string): void;
}
