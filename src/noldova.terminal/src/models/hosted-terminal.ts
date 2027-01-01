/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalExited, TerminalSize } from "@noldova/terminal.protocol";

import { Resources } from "../resources.ts";
import type { CommandTracker } from "../services/command-tracker.ts";
import type { DeferredPtyProcess } from "../services/deferred-pty-process.ts";
import type { TerminalSession } from "../services/terminal-session.ts";
import type { MirrorLine } from "./mirror-line.ts";
import type { RequestClient } from "./request-client.ts";
import type { Shell } from "./shell.ts";
import { TerminalOpening } from "./terminal-opening.ts";
import type { WaitingRun } from "./waiting-run.ts";

export class HostedTerminal {
  private readonly opening: TerminalOpening;
  private pendingInterrupt: AbortController | null = null;
  private countsFolderReports: boolean = true;
  private isFolderReportHeld: boolean = false;
  private heldFolderReport: string | null = null;

  public readonly session: TerminalSession;
  public readonly shell: Shell;
  public readonly folder: string;
  public readonly ownerSessionId: string | null;
  public readonly isPanelTerminal: boolean;
  public readonly owner: string | null;
  public readonly connection: number | null;
  public readonly environment: Readonly<Record<string, string>> | null;
  public isRestarting: boolean = false;
  public isEndSent: boolean = false;
  public heldExit: TerminalExited | null = null;
  public inputCount: number = 0;
  public keyCount: number = 0;
  public hasPersonInput: boolean = false;
  public hasMoved: boolean = false;
  public inputReceivedLength: number | null = null;
  public inputTime: number = 0;
  public typedTime: number = 0;
  public inputPrompt: number | null = null;
  public inputCommandMarks: number = 0;
  public restarts: Promise<void> = Promise.resolve();
  public isSized: boolean = false;
  /** The size its pane had last, also after its shell ended, when the terminal keeps the size it ended at. */
  public paneSize: TerminalSize | null = null;
  public opensTab: boolean = true;
  /** The key of the window it belongs to, or null when no window opened it. */
  public windowKey: string | null = null;
  public launcher: RequestClient | null = null;
  public keepsAlive: boolean = false;
  public isClosing: boolean = false;
  public fitWindow: RequestClient | null = null;
  public deferredShell: DeferredPtyProcess | null = null;
  public startTemporaryFolder: string | null = null;
  /** The stretch between two changes of the suggestions' setting in which its shell's last prompt began, or null before the first. */
  public promptStretch: number | null = null;
  /** The last stretch from which on the shell is known to have read all that was typed before it. */
  public suggestedStretch: number = 0;
  public startPath: string | null = null;
  public pendingCommand: AbortController | null = null;
  public launchCommandOffset: number | null = null;
  public readonly runs: Map<string, Promise<MirrorLine>> = new Map<string, Promise<MirrorLine>>();
  public readonly paneClients: Map<string, RequestClient> = new Map<string, RequestClient>();
  public name: string | null = null;
  public isRunStarting: boolean = false;
  public waitingRun: WaitingRun | null = null;
  public typedEnds: number = 1;
  public paste: string = String.empty;

  public constructor(session: TerminalSession, shell: Shell, folder: string, ownerSessionId: string | null, isPanelTerminal: boolean,
    owner: string | null, connection: number | null, environment: Readonly<Record<string, string>> | null = null) {
    this.session = session;
    this.shell = shell;
    this.folder = folder;
    this.ownerSessionId = ownerSessionId;
    this.isPanelTerminal = isPanelTerminal;
    this.owner = owner;
    this.connection = connection;
    this.environment = environment;
    this.opening = new TerminalOpening(owner, connection);
  }

  public keepFolderReports(isOwnShell: boolean, isOwnFolder: boolean): void {
    this.countsFolderReports = isOwnShell;
    this.isFolderReportHeld = !isOwnFolder;
  }

  public countsFolderReport(cwd: string): boolean {
    if (!this.countsFolderReports)
      return false;
    if (this.isFolderReportHeld) {
      this.heldFolderReport ??= cwd;
      if (cwd === this.heldFolderReport)
        return false;
      this.isFolderReportHeld = false;
    }
    return true;
  }

  public get hasRecentInput(): boolean {
    return Date.now() - this.inputTime < Resources.echoSettleMilliseconds;
  }

  public get hasRecentTyping(): boolean {
    return Date.now() - this.typedTime < Resources.echoSettleMilliseconds;
  }

  public get hasUnreadInput(): boolean {
    const commands: CommandTracker = this.session.commands;
    const prompt: number | null = commands.promptIdentity;
    return this.hasRecentInput &&
      (Object.isNull(this.inputPrompt) ||
        Object.isNull(prompt) ||
        prompt === this.inputPrompt ||
        commands.commandMarks === this.inputCommandMarks);
  }

  public get isFree(): boolean {
    return Object.isNull(this.ownerSessionId) &&
      !this.session.hasExited &&
      !this.isRestarting &&
      Object.isNull(this.pendingCommand) &&
      this.session.commands.hasMarks &&
      !this.hasUnreadInput &&
      this.session.readPromptLine() === String.empty;
  }

  public get isDrawingPrompt(): boolean {
    return Object.isNull(this.ownerSessionId) &&
      !this.session.hasExited &&
      !this.isRestarting &&
      Object.isNull(this.pendingCommand) &&
      this.session.commands.isDrawingPrompt;
  }

  public recordInput(isReply: boolean = false, data: string = String.empty, isAgent: boolean = false): void {
    this.inputReceivedLength = this.session.receivedLength;
    if (isReply)
      return;
    const commands: CommandTracker = this.session.commands;
    this.record(commands.isWaitingAtPrompt && !HostedTerminal.hasTextAfterLineBreak(data) ? commands.promptIdentity : null, isAgent);
  }

  public recordRunInput(): void {
    this.inputReceivedLength = this.session.receivedLength;
    this.record(this.typedEnds === 1 ? this.session.commands.promptIdentity : null, false);
  }

  public addRun(runId: string, startLine: Promise<MirrorLine>): void {
    this.runs.set(runId, startLine);
    for (const [oldest, start] of [...this.runs].slice(0, Math.max(0, this.runs.size - Resources.maximumKeptRuns)))
      this.forgetRun(oldest, start);
  }

  public clearRuns(): void {
    for (const [runId, start] of [...this.runs])
      this.forgetRun(runId, start);
  }

  public beginInterrupt(): AbortSignal {
    const interrupting: AbortController = new AbortController();
    this.pendingInterrupt = interrupting;
    return interrupting.signal;
  }

  public endInterrupt(): void {
    this.pendingInterrupt = null;
  }

  public cancelCommand(): void {
    this.pendingCommand?.abort();
    this.pendingCommand = null;
    this.pendingInterrupt?.abort();
    this.pendingInterrupt = null;
  }

  /** Every close begins with this, before it waits for anything: nothing more reaches the shell, nor one that a restart still starts. */
  public beginClose(): void {
    this.isClosing = true;
    this.cancelCommand();
    this.session.beginClose();
  }

  public isReachedBy(connection: number, isApp: boolean): boolean {
    return this.opening.isReachedBy(connection, isApp);
  }

  private record(prompt: number | null, isAgent: boolean): void {
    this.inputCount++;
    this.inputTime = Date.now();
    if (!isAgent)
      this.typedTime = this.inputTime;
    this.inputPrompt = prompt;
    this.inputCommandMarks = this.session.commands.commandMarks;
  }

  private static hasTextAfterLineBreak(data: string): boolean {
    return data.replace(Resources.bracketedPastes, String.empty).split(Resources.lineBreaks).slice(1).some(t => t !== String.empty);
  }

  private forgetRun(runId: string, start: Promise<MirrorLine>): void {
    void start.then(t => t.dispose(), () => undefined);
    this.runs.delete(runId);
  }
}
