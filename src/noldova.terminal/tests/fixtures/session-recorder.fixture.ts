/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalCommandEnded, TerminalCommandStart, TerminalCommandStarted, TerminalCwd, TerminalExited, TerminalOutput, TerminalPaneReference, TerminalReference, TerminalScreen,
  TerminalTitle } from "@noldova/terminal.protocol";

import type { ITerminalSessionListener } from "../../src/interfaces/i-terminal-session-listener.ts";

export class SessionRecorder implements ITerminalSessionListener {
  public readonly outputs: TerminalOutput[] = [];
  public readonly exits: TerminalExited[] = [];
  public readonly titles: TerminalTitle[] = [];
  public readonly cwds: TerminalCwd[] = [];
  public readonly commandEnds: TerminalCommandEnded[] = [];
  public readonly promptStarts: TerminalReference[] = [];
  public readonly commands: string[] = [];
  public readonly lines: string[] = [];
  public readonly starts: TerminalCommandStart[] = [];
  public readonly printed: string[] = [];
  public readonly screens: boolean[] = [];
  public readonly detached: TerminalPaneReference[] = [];
  public readonly failures: string[] = [];
  public readonly unaskedResizes: string[] = [];
  public readonly endFailures: string[] = [];
  public readonly inputFailures: string[] = [];
  public readonly missingMarks: string[] = [];
  private readonly failureWaiters: ((message: string) => void)[] = [];

  public get text(): string {
    return this.outputs.map(t => t.data).join(String.empty);
  }

  public onOutput(output: TerminalOutput): void {
    this.outputs.push(output);
  }

  public onExited(exited: TerminalExited): void {
    this.exits.push(exited);
  }

  public onTitleChanged(title: TerminalTitle): void {
    this.titles.push(title);
  }

  public onCwdChanged(cwd: TerminalCwd): void {
    this.cwds.push(cwd);
  }

  public onCommandEnded(ended: TerminalCommandEnded): void {
    this.commandEnds.push(ended);
  }

  public onPromptStarted(reference: TerminalReference): void {
    this.promptStarts.push(reference);
  }

  public onCommandStarted(started: TerminalCommandStarted): void {
    this.commands.push(started.command);
  }

  public onOutputStarted(start: TerminalCommandStart): void {
    this.starts.push(start);
  }

  public onOutputPrinted(reference: TerminalReference): void {
    this.printed.push(reference.sessionId);
  }

  public onScreenChanged(screen: TerminalScreen): void {
    this.screens.push(screen.isAlternate);
  }

  public onDetached(pane: TerminalPaneReference): void {
    this.detached.push(pane);
  }

  public onFailed(sessionId: string, message: string): void {
    const failure: string = `${sessionId}: ${message}`;
    this.failures.push(failure);
    for (const waiter of this.failureWaiters.splice(0))
      waiter(failure);
  }

  public readonly promptWaits: (number | null)[] = [];

  public expectCommand(promptMilliseconds: number | null): (command: string) => void {
    this.promptWaits.push(promptMilliseconds);
    return t => this.lines.push(t);
  }

  public onResizeUnasked(sessionId: string): void {
    this.unaskedResizes.push(sessionId);
  }

  public onInputFailed(sessionId: string, message: string): void {
    this.inputFailures.push(`${sessionId}: ${message}`);
  }

  public onMarksMissing(sessionId: string): void {
    this.missingMarks.push(sessionId);
  }

  public onEndFailed(sessionId: string, message: string): void {
    this.endFailures.push(`${sessionId}: ${message}`);
  }

  public nextFailureAsync(): Promise<string> {
    return new Promise<string>(resolve => this.failureWaiters.push(resolve));
  }
}
