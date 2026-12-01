/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import type { TerminalCommandEnded } from "../models/terminal-command-ended.ts";
import type { TerminalCommandStart } from "../models/terminal-command-start.ts";
import type { TerminalCommandStarted } from "../models/terminal-command-started.ts";
import type { TerminalCwd } from "../models/terminal-cwd.ts";
import type { TerminalExited } from "../models/terminal-exited.ts";
import type { TerminalReference } from "../models/terminal-reference.ts";
import type { TerminalScreen } from "../models/terminal-screen.ts";

export interface ITerminalSessionEvents {
  onCommandStarted?(started: TerminalCommandStarted): void;

  onOutputStarted?(start: TerminalCommandStart): void;

  onOutputPrinted?(reference: TerminalReference): void;

  onCommandEnded?(ended: TerminalCommandEnded): void;

  onPromptStarted?(reference: TerminalReference): void;

  onCwdChanged?(cwd: TerminalCwd): void;

  onScreenChanged?(screen: TerminalScreen): void;

  onExited?(exited: TerminalExited): void;
}
