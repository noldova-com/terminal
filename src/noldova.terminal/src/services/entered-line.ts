/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { CommandTracker } from "./command-tracker.ts";
import type { TerminalSession } from "./terminal-session.ts";

export class EnteredLine {
  private readonly session: TerminalSession;
  private readonly commands: CommandTracker;
  private readonly marks: number;
  private readonly prompt: number | null;

  public constructor(session: TerminalSession) {
    this.session = session;
    this.commands = session.commands;
    this.marks = session.commands.commandMarks;
    this.prompt = session.commands.promptIdentity;
  }

  public get isLost(): boolean {
    return this.session.hasExited || this.session.commands !== this.commands;
  }

  public get isWaiting(): boolean {
    return !this.isLost && !this.hasMarks && (this.commands.isDrawingPrompt || this.commands.promptIdentity === this.prompt);
  }

  public get isStarted(): boolean {
    return !this.isLost && this.commands.commandMarks === this.marks + 1 && !Object.isNull(this.commands.runningCommand);
  }

  public get hasMarks(): boolean {
    return this.commands.commandMarks !== this.marks;
  }
}
