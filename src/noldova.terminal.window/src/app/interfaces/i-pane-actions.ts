/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export interface IPaneActions {
  find(): void;
  findNext(isBackward: boolean): void;
  clear(): void;
  hasCommands(isForKeys: boolean): boolean;
  goToCommand(isUp: boolean): void;
  /** `isAbove` is for the command whose output starts above the first line the pane has. */
  copyOutput(isAbove: boolean): void;
  isMenuAbove(): boolean;
  sessionId(): string;
  /** `line` is where the command stands among the stored lines. False while the pane can't show it yet. */
  goToAsync(commandId: number, line: number): Promise<boolean>;
}
