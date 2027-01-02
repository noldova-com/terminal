/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import type { IModuleLog } from "@noldova/desktop.runtime";

import type { IFileSystemWriter } from "../interfaces/i-file-system-writer.ts";
import type { HostedTerminal } from "../models/hosted-terminal.ts";
import { TerminalPrompt } from "../models/terminal-prompt.ts";
import { Resources } from "../resources.ts";
import { CommandStatus } from "../tools/enums/command-status.ts";
import { InterruptOutcome } from "../tools/enums/interrupt-outcome.ts";
import { HeldTerminalException } from "../tools/exceptions/held-terminal.exception.ts";
import { StaleTerminalException } from "../tools/exceptions/stale-terminal.exception.ts";
import type { IAgentCommand } from "../tools/interfaces/i-agent-command.ts";
import type { IAgentTerminal } from "../tools/interfaces/i-agent-terminal.ts";
import type { ITerminalPrompt } from "../tools/interfaces/i-terminal-prompt.ts";
import type { OutputChunk } from "../tools/models/output-chunk.ts";
import { EnteredLine } from "./entered-line.ts";
import { LogFile } from "./log-file.ts";
import { OneShotCommand } from "./one-shot-command.ts";
import { ShellCommand } from "./shell-command.ts";
import type { TerminalHost } from "./terminal-host.ts";
import type { TerminalSession } from "./terminal-session.ts";

export class AgentTerminal implements IAgentTerminal {
  private static readonly unending: AbortSignal = new AbortController().signal;
  private readonly hosted: HostedTerminal;
  private readonly host: TerminalHost;
  private readonly writer: IFileSystemWriter;
  private readonly logFolder: string;
  private readonly log: IModuleLog;
  private logFile: LogFile | undefined;
  private oneShot: OneShotCommand | undefined;
  private starting: Promise<void> | undefined;
  private isStartWaiting: boolean;

  public constructor(hosted: HostedTerminal, host: TerminalHost, writer: IFileSystemWriter, logFolder: string, log: IModuleLog) {
    this.hosted = hosted;
    this.host = host;
    this.writer = writer;
    this.logFolder = logFolder;
    this.log = log;
    this.logFile = undefined;
    this.oneShot = undefined;
    this.starting = undefined;
    this.isStartWaiting = false;
  }

  public get id(): string {
    return this.session.sessionId;
  }

  public get title(): string {
    return this.session.title;
  }

  public get name(): string | null {
    return this.hosted.name;
  }

  public get shellName(): string {
    return this.hosted.shell.name;
  }

  public get shellId(): string {
    return this.hosted.shell.id;
  }

  public get shellPath(): string {
    return this.hosted.shell.file;
  }

  public get startFolder(): string {
    return this.hosted.folder;
  }

  public get ownerSessionId(): string | null {
    return this.hosted.ownerSessionId;
  }

  public get owner(): string | null {
    return this.hosted.owner;
  }

  public get hasShellIntegration(): boolean {
    return this.session.commands.hasMarks;
  }

  public get isRunning(): boolean {
    return !this.session.hasExited;
  }

  public get isStarting(): boolean {
    return this.isStartWaiting && this.isRunning;
  }

  public get isAwaitingSecret(): boolean {
    if (this.oneShot?.isRunning === true)
      return this.oneShot.status === CommandStatus.AwaitingInput;
    return this.isRunning && !this.session.commands.isAtPrompt && this.session.text.isAwaitingSecret;
  }

  public get hasPersonInput(): boolean {
    return this.hosted.hasPersonInput;
  }

  public get hasPendingLine(): boolean {
    return this.hosted.hasRecentTyping || (this.hasShellIntegration && (this.session.readPromptLine() ?? String.empty).length > 0);
  }

  public get hasOpenWork(): boolean {
    return this.isRunning || this.oneShot?.isRunning === true || this.logFile?.isWriting === true;
  }

  private get hasUnechoedInput(): boolean {
    const received: number | null = this.hosted.inputReceivedLength;
    if (Object.isNull(received) || !this.hosted.hasRecentInput)
      return false;
    return !this.hasShellIntegration || this.hosted.hasUnreadInput;
  }

  private get isIntegrationReady(): boolean {
    return !this.session.hasIntegration || this.session.hasExited || !Object.isNull(this.session.commands.promptEndOffset);
  }

  private get session(): TerminalSession {
    return this.hosted.session;
  }

  public readPrompt(): ITerminalPrompt {
    if (!this.hasShellIntegration)
      return new TerminalPrompt(this.isRunning && !this.isStarting && this.oneShot?.isRunning !== true && !this.hasUnechoedInput, null, null,
        this.isAwaitingSecret, this.hosted.inputCount, this.session.inputPeriod);
    const isIdle: boolean = this.isRunning && !this.hasUnechoedInput && this.session.readPromptLine() === String.empty;
    return new TerminalPrompt(isIdle, this.session.commands.cwd, this.session.commands.promptIdentity, this.isAwaitingSecret, this.hosted.inputCount, this.session.inputPeriod);
  }

  public readOneShotLine(command: string): string | null {
    return this.hasShellIntegration ? null : OneShotCommand.toLaunch(this.hosted.shell, command).commandLine;
  }

  public run(command: string, expected: ITerminalPrompt, timeoutMilliseconds: number): IAgentCommand {
    this.requireExpected(expected);
    const logFile: LogFile = this.openLogFile();
    if (this.hasShellIntegration) {
      this.requireDelivery(command + Resources.enterKey);
      return new ShellCommand(this.session, command, timeoutMilliseconds, logFile.path);
    }
    this.oneShot = new OneShotCommand(this.host, this.hosted.shell, this.hosted.folder, command, timeoutMilliseconds, logFile, this.log);
    return this.oneShot;
  }

  public write(keys: string, expected: ITerminalPrompt): void {
    this.requireExpected(expected);
    if (this.oneShot?.isRunning !== true && keys !== Resources.interruptKey)
      this.requireDelivery(keys);
    this.send(keys, expected.inputPeriod);
  }

  public async interruptAsync(expected: ITerminalPrompt, requireStill: () => void, signal: AbortSignal): Promise<InterruptOutcome> {
    this.requireExpected(expected);
    if (this.oneShot?.isRunning === true || !this.session.hasUnstartedLine) {
      this.send(Resources.interruptKey, expected.inputPeriod);
      return InterruptOutcome.Sent;
    }
    const line: EnteredLine = new EnteredLine(this.session);
    await this.session.waitForStartedAsync(() => line.isWaiting, () => line.isStarted, signal);
    if (line.isWaiting || line.isStarted) {
      requireStill();
      if (this.hosted.inputCount !== expected.inputCount)
        throw new StaleTerminalException(this.id);
      this.send(Resources.interruptKey, expected.inputPeriod);
      await this.session.changes.waitUntilAsync(() => AgentTerminal.isOver(AgentTerminal.readInterrupted(line)), Resources.graceMilliseconds, signal);
    }
    return AgentTerminal.readInterrupted(line);
  }

  public async closeAsync(): Promise<void> {
    await this.oneShot?.endAsync();
    await this.host.closeTerminalAsync(this.id);
    await this.flushLogAsync();
  }

  public async endAsync(): Promise<void> {
    await Promise.all([this.oneShot?.stopAsync(), this.session.endAsync()]);
  }

  public async flushLogAsync(): Promise<void> {
    await this.logFile?.flushAsync();
  }

  public readSince(offset: number): OutputChunk {
    return this.session.text.readSince(offset);
  }

  public waitForOutputAsync(offset: number, timeoutMilliseconds: number, signal: AbortSignal): Promise<void> {
    return this.session.changes.waitUntilAsync(() => this.session.hasExited || this.session.text.endOffset > offset, timeoutMilliseconds, signal);
  }

  /** Waits a moment while the shell's cursor request holds input, so that keys go to the shell at once. */
  public waitForInputAsync(signal: AbortSignal): Promise<void> {
    return this.session.waitForCursorAnswerAsync(signal);
  }

  public async waitForIntegrationAsync(signal: AbortSignal): Promise<void> {
    const starting: Promise<void> = this.starting ??= this.waitForStartAsync();
    await new Promise<void>(resolve => {
      const done = (): void => {
        signal.removeEventListener(Resources.abortEvent, done);
        resolve();
      };
      signal.addEventListener(Resources.abortEvent, done, { once: true });
      if (signal.aborted)
        done();
      void starting.then(done, done);
    });
  }

  private async waitForStartAsync(): Promise<void> {
    this.isStartWaiting = true;
    try {
      await this.session.waitForStartAsync(() => this.isIntegrationReady || this.session.commands.isLoaded, AgentTerminal.unending);
      if (this.session.commands.isLoaded)
        await this.session.changes.waitUntilAsync(() => this.isIntegrationReady, Resources.shellStartMilliseconds, AgentTerminal.unending);
    }
    finally {
      this.isStartWaiting = false;
    }
  }

  private send(data: string, period: number): void {
    if (this.oneShot?.isRunning === true)
      this.oneShot.write(data);
    else {
      this.hosted.recordInput(false, data, true);
      this.session.write(data, period);
    }
  }

  private openLogFile(): LogFile {
    if (Object.isUndefined(this.logFile)) {
      const logFile: LogFile = new LogFile(this.writer, path.join(this.logFolder, this.id + Resources.logFileExtension), this.log);
      this.session.text.subscribe(t => logFile.append(t));
      this.logFile = logFile;
    }
    return this.logFile;
  }

  private requireExpected(expected: ITerminalPrompt): void {
    if (!this.readPrompt().equals(expected))
      throw new StaleTerminalException(this.id);
  }

  /** Text that waited would reach whatever the terminal asks then, such as a password, which only the person answers. */
  private requireDelivery(keys: string): void {
    if (this.session.holds(keys))
      throw new HeldTerminalException(this.id);
  }

  private static readInterrupted(line: EnteredLine): InterruptOutcome {
    if (line.isWaiting)
      return InterruptOutcome.NotStarted;
    if (line.isStarted)
      return InterruptOutcome.Running;
    return line.isLost || line.hasMarks ? InterruptOutcome.Ended : InterruptOutcome.NotRun;
  }

  private static isOver(outcome: InterruptOutcome): boolean {
    return outcome === InterruptOutcome.Ended || outcome === InterruptOutcome.NotRun;
  }
}
