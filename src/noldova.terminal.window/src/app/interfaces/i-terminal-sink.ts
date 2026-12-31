/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalAttachment, TerminalExit, TerminalInputEdge, TerminalInputStart, TerminalLineRange } from "@noldova/terminal.protocol";

export interface ITerminalSink {
  /** Called as an attachment is asked for. What it returns takes over the attachment's commands, unless they no longer count by then, or null once none will come. */
  expectCommands(): (commands: readonly string[] | null) => void;
  /** Draws the attachment's screen, then hands its commands to `takeCommands`; `missed` is the output between what the sink was given and that screen, or empty when it isn't known. */
  drawAsync(attachment: TerminalAttachment, isRecovering: boolean, missed: string, takeCommands: (commands: readonly string[]) => void): Promise<void>;
  write(data: string, written: () => void): void;
  markInput(edge: TerminalInputEdge, start: TerminalInputStart | null): void;
  addCommand(command: string): void;
  follow(stored: TerminalLineRange): void;
  showTitle(title: string): void;
  showCwd(cwd: string): void;
  showExit(exit: TerminalExit): void;
  showRunning(): void;
  showLost(): void;
}
