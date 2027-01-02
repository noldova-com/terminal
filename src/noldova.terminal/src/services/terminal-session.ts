/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ForegroundProcess } from "@noldova/desktop.runtime";
import { EndedBy, Resources as ProtocolResources, TerminalAttachment, TerminalCommandEnded, TerminalCommandStart, TerminalCommandStarted, TerminalCwd, TerminalExit, TerminalExited, TerminalInputEdge, TerminalInputMark, TerminalOutput, TerminalPaneReference, TerminalReference, TerminalScreen, TerminalShellKind, TerminalSize, TerminalSummary, TerminalTitle, type TerminalLinePage, type TerminalRunOutput, type WindowsPty } from "@noldova/terminal.protocol";

import { MarkKind } from "../enums/mark-kind.ts";
import type { IPtyProcess } from "../interfaces/i-pty-process.ts";
import type { ITerminalSessionListener } from "../interfaces/i-terminal-session-listener.ts";
import type { MirrorLine } from "../models/mirror-line.ts";
import type { MirrorSnapshot } from "../models/mirror-snapshot.ts";
import { ShellMark } from "../models/shell-mark.ts";
import { ShellOptionsReply } from "../models/shell-options-reply.ts";
import type { TerminalHistoryPaths } from "../models/terminal-history-paths.ts";
import type { TrackedCommand } from "../models/tracked-command.ts";
import { TypedLine } from "../models/typed-line.ts";
import { Resources } from "../resources.ts";
import { ChangeSignal } from "./change-signal.ts";
import { CommandPromptFolder } from "./command-prompt-folder.ts";
import { CommandPromptLineReporter } from "./command-prompt-line-reporter.ts";
import { CommandPromptLine } from "./command-prompt-line.ts";
import { CommandTracker } from "./command-tracker.ts";
import { FailureText } from "./failure-text.ts";
import { FlowController } from "./flow-controller.ts";
import { MarkScanner } from "./mark-scanner.ts";
import { OutputBatcher } from "./output-batcher.ts";
import { OutputLog } from "./output-log.ts";
import { PrintedText } from "./printed-text.ts";
import { PseudoTerminal } from "./pseudo-terminal.ts";
import { ResizeWakeup } from "./resize-wakeup.ts";
import { ShellOptionsQueue } from "./shell-options-queue.ts";
import { StartKeys } from "./start-keys.ts";
import { TerminalHistory } from "./terminal-history.ts";
import { TerminalMirror } from "./terminal-mirror.ts";

export class TerminalSession {
  private readonly listener: ITerminalSessionListener;
  private readonly windowsPty: WindowsPty | null;
  private readonly history: TerminalHistory;
  private readonly mirror: TerminalMirror;
  private readonly batcher: OutputBatcher;
  private readonly flow: FlowController;
  private readonly wakeup: ResizeWakeup | null;
  private readonly commandPrompt: CommandPromptLine | null;
  private readonly marksInput: boolean;
  private readonly shellKind: TerminalShellKind;
  private promptFolder: CommandPromptFolder | null = null;
  private terminal: PseudoTerminal;
  private scanner: MarkScanner | null;
  private size: TerminalSize;
  private exit: TerminalExit | null = null;
  private endsInput: boolean = false;
  private receivedOffset: number = 0;
  private reportedCwd: string | null = null;
  private readonly typedLines: Set<TypedLine> = new Set<TypedLine>();
  private readonly restartOffsets: number[] = [];
  private readonly options: ShellOptionsQueue = new ShellOptionsQueue();
  private isPromptNew: boolean = false;
  private enteredAt: number | null = null;
  /** Since when the shell waits at its prompt, or null while it draws one or sent no end of it. */
  private promptedAt: number | null = null;
  private idleAt: number = 0;
  private printing: PrintedText | null = null;
  private hasAnsweredOptions: boolean = false;
  private startKeys: StartKeys = this.keepStartKeys();
  private period: number = 0;
  /** Whether the shell completed a prompt, which its start mark alone doesn't say. */
  private hasPromptEnd: boolean = false;
  private readonly disposal: AbortController = new AbortController();

  public readonly sessionId: string;
  public readonly shellId: string;
  public commands: CommandTracker = this.trackCommands();
  public readonly text: OutputLog;
  public readonly changes: ChangeSignal = new ChangeSignal();
  public hasIntegration: boolean;
  public hasPrompted: boolean = false;
  public promptLine: Promise<MirrorLine> | null = null;

  public constructor(
    sessionId: string,
    shellId: string,
    size: TerminalSize,
    process: IPtyProcess,
    nonce: string | null,
    windowsPty: WindowsPty | null,
    historyPaths: TerminalHistoryPaths | null,
    storedLimit: number,
    listener: ITerminalSessionListener,
    textLimit: number,
    shellKind: TerminalShellKind,
    marksInput: boolean) {
    this.sessionId = sessionId;
    this.shellKind = shellKind;
    this.marksInput = marksInput;
    this.shellId = shellId;
    this.size = size;
    this.windowsPty = windowsPty;
    this.scanner = Object.isNull(nonce) ? null : new MarkScanner(nonce);
    this.hasIntegration = !Object.isNull(nonce);
    this.listener = listener;
    this.text = new OutputLog(textLimit);
    this.text.subscribe(t => {
      for (const line of this.typedLines)
        line.read(t);
    });
    this.history = new TerminalHistory(historyPaths, storedLimit, () => this.flow.acknowledgeStoring(this.history.backlog));
    this.mirror = new TerminalMirror(size, this.history, {
      onReply: t => this.terminal.answer(t),
      onParsed: t => this.flow.acknowledgeMirror(t, this.history.backlog),
      onTitleChanged: t => {
        this.promptFolder?.changeTitle(t);
        this.listener.onTitleChanged(new TerminalTitle(this.sessionId, t));
      },
      onScreenChanged: t => this.listener.onScreenChanged(new TerminalScreen(this.sessionId, t))
    });
    this.batcher = new OutputBatcher({
      onBatch: (offset, data, inputs) => this.listener.onOutput(new TerminalOutput(this.sessionId, offset, data, this.history.stored, inputs))
    });
    this.flow = new FlowController({
      onPause: () => this.terminal.pause(),
      onResume: () => {
        // What the shell sent while it was paused comes late, so the wait counts from here.
        if (!Object.isNull(this.promptedAt))
          this.promptedAt = Date.now();
        this.terminal.resume();
      },
      onStalled: t => this.listener.onDetached(new TerminalPaneReference(this.sessionId, t))
    });
    this.wakeup = !Object.isNull(windowsPty) && shellKind === TerminalShellKind.Bash ? new ResizeWakeup(t => this.terminal.write(t)) : null;
    this.commandPrompt = marksInput && shellKind === TerminalShellKind.CommandPrompt ? this.followCommandPrompt() : null;
    this.terminal = this.startTerminal(process);
  }

  public get pid(): number | null {
    return this.terminal.pid;
  }

  /** Whether the shell gets no input any more, since its terminal closes or restarts. */
  public get isClosing(): boolean {
    return this.terminal.isClosing;
  }

  public get isEndForced(): boolean {
    return this.terminal.isEndForced;
  }

  public readForegroundProcessAsync(): Promise<ForegroundProcess | null> {
    return this.terminal.readForegroundProcessAsync();
  }

  public readCommandPromptFolderAsync(): Promise<string | null> {
    return this.terminal.readCommandPromptFolderAsync();
  }

  public get commandPromptFolder(): CommandPromptFolder | null {
    return this.promptFolder;
  }

  public followCommandPromptFolder(isLocalAsync: (folder: string) => Promise<boolean>): void {
    this.promptFolder = new CommandPromptFolder(this.mirror, this.changes, () => this.readCommandPromptFolderAsync(), isLocalAsync, {
      onMoved: t => this.reportCwd(t),
      onFailed: t => this.listener.onFailed(this.sessionId, t)
    });
  }

  public get title(): string {
    return this.mirror.title;
  }

  public get cwd(): string | null {
    return this.reportedCwd;
  }

  public get shellPath(): string | null {
    return this.commands.path;
  }

  public get shellTemporaryFolder(): string | null {
    return this.commands.temporaryFolder;
  }

  public get shellHome(): string | null {
    return this.commands.home;
  }

  public get shellModulePath(): string | null {
    return this.commands.modulePath;
  }

  public get shellNames(): ReadonlySet<string> | null {
    return this.commands.names;
  }

  public get shellBuiltins(): ReadonlySet<string> | null {
    return this.commands.builtins;
  }

  public get isShellPathReset(): boolean {
    return this.commands.isPathReset;
  }

  public get isShellModulePathReset(): boolean {
    return this.commands.isModulePathReset;
  }

  public get prompts(): number {
    return this.commands.prompts;
  }

  public get run(): number {
    return this.restartOffsets.length;
  }

  public endOfRun(run: number): number | null {
    return this.restartOffsets[run] ?? null;
  }

  public get hasExited(): boolean {
    return !Object.isNull(this.exit);
  }

  public get hasUnstartedLine(): boolean {
    return !this.hasExited && this.commands.isAtPrompt && this.commands.hasEnteredLine && Object.isNull(this.commands.runningCommand);
  }

  public get receivedLength(): number {
    return this.receivedOffset;
  }

  /** Goes up with every close, restart and reopening. Who wants to type takes it when asked to, and shows it when it types. */
  public get inputPeriod(): number {
    return this.period;
  }

  /** Whether input that was asked for in this period may still be typed. Otherwise it was meant for a shell that was closed or replaced since. */
  public takesInputOf(period: number): boolean {
    return period === this.period && !this.isClosing;
  }

  /** Types into the shell, unless it was closed, restarted or reopened since the input was asked for. */
  public write(data: string, period: number, isKey: boolean = true, isPerson: boolean = false): void {
    if (!this.takesInputOf(period))
      return;
    if (isKey) {
      this.options.cancel();
      this.promptFolder?.type(data);
    }
    this.beforeInput();
    for (let lines = data.replace(Resources.bracketedPastes, String.empty).split(Resources.lineBreaks).length - 1; lines > 0; lines--) {
      this.commands.enterLine();
      this.enteredAt = Date.now();
    }
    this.commandPrompt?.type(data, isPerson);
    this.startKeys.type(data);
  }

  /** Types what `write` took before the shell ran. `failed` hears why the shell didn't take it. */
  public typeKept(data: string, failed: (error: unknown) => void): void {
    this.startKeys.type(data, failed);
  }

  /** Whether these keys would wait instead of going to the shell now. */
  public holds(keys: string): boolean {
    return this.terminal.isKeepingInput || this.terminal.isHoldingKeys || this.startKeys.holds(keys);
  }

  /** Waits while keys are held for the answer to the shell's cursor request, which comes at once or is given up soon. */
  public async waitForCursorAnswerAsync(signal: AbortSignal): Promise<void> {
    const deadline: number = Date.now() + Resources.cursorAnswerMilliseconds;
    while (this.terminal.isHoldingKeys && Date.now() < deadline && !signal.aborted)
      await this.changes.waitUntilAsync(() => !this.terminal.isHoldingKeys, Resources.foregroundPollMilliseconds, signal);
  }

  public sendFolder(keys: string, folder: string, period: number): void {
    if (!this.takesInputOf(period))
      return;
    this.options.cancel();
    this.beforeInput();
    this.terminal.write(`${keys}${Buffer.from(folder).toString(Resources.folderEncoding)}${Resources.enterKey}`);
  }

  public typeLine(text: string): TypedLine {
    const line: TypedLine = new TypedLine(this.text.endOffset, text);
    this.typedLines.add(line);
    this.write(text + Resources.enterKey, this.period);
    return line;
  }

  public async waitForStartAsync(isStarted: () => boolean, signal: AbortSignal): Promise<boolean> {
    const startedAt: number = Date.now();
    await this.changes.waitUntilAsync(isStarted, Resources.integrationWaitMilliseconds, signal);
    if (!this.hasIntegration || isStarted() || this.text.endOffset > 0)
      return false;
    await this.changes.waitUntilAsync(() => isStarted() || this.text.endOffset > 0,
      Math.max(0, Resources.shellStartMilliseconds - (Date.now() - startedAt)), signal);
    return true;
  }

  public async waitForStartedAsync(isWaiting: () => boolean, isStarted: () => boolean, signal: AbortSignal): Promise<void> {
    const deadline: number = Date.now() + Resources.runInterruptWaitMilliseconds;
    await this.changes.waitUntilAsync(() => !isWaiting(), Resources.runInterruptWaitMilliseconds, signal);
    if (isStarted())
      await this.waitForCommandAsync(isStarted, deadline, signal).catch(() => false);
  }

  public async waitForCommandAsync(isStarted: () => boolean, deadline: number, signal: AbortSignal): Promise<boolean> {
    for (;;) {
      const foreground: ForegroundProcess | null = await this.readForegroundProcessAsync();
      if (!isStarted() || signal.aborted)
        return false;
      const isCommand: boolean = Object.isNull(foreground) || foreground.group !== this.pid;
      if (isCommand && (Object.isNull(foreground) || !foreground.isTerminalProgram))
        return true;
      if (Date.now() >= deadline)
        return isCommand;
      await this.changes.waitUntilAsync(() => !isStarted(), Math.min(Resources.foregroundPollMilliseconds, deadline - Date.now()), signal);
    }
  }

  public async askOptionsAsync(keys: string, period: number): Promise<ShellOptionsReply> {
    if (!this.takesInputOf(period) ||
      !this.hasIntegration ||
      !this.commands.hasOptionsBinding ||
      !this.commands.isWaitingAtPrompt ||
      !Object.isNull(this.commands.runningCommand) ||
      !Object.isNull(this.exit))
      return ShellOptionsReply.none;
    const reply: Promise<ShellOptionsReply> = this.options.askAsync(this.hasAnsweredOptions
      ? Resources.optionsMilliseconds
      : Resources.firstOptionsMilliseconds);
    this.beforeInput();
    this.terminal.write(keys);
    const answered: ShellOptionsReply = await reply;
    if (answered.isTimedOut)
      this.write(Resources.tabKey, period);
    return answered;
  }

  public isBracketedPasteAsync(): Promise<boolean> {
    return this.mirror.isBracketedPasteAsync();
  }

  public readPromptLine(): string | null {
    const promptEnd: number | null = this.commands.promptEndOffset;
    if (Object.isNull(promptEnd) || !Object.isNull(this.commands.runningCommand))
      return null;
    let line: string = String.empty;
    let from: number = promptEnd;
    for (const span of this.commands.rightPrompts)
      if (span.start >= promptEnd && !Object.isNull(span.end)) {
        line += this.text.readRange(from, span.start);
        from = span.end;
      }
    return (line + this.text.readRange(from, this.text.endOffset)).trim();
  }

  public resize(size: TerminalSize): void {
    if (size.equals(this.size))
      return;
    this.size = size;
    this.terminal.resize(size);
    this.watchResize();
    this.mirror.resize(size);
  }

  public async attachAsync(paneId: string, readCommands: () => readonly string[]): Promise<TerminalAttachment> {
    // A pane that attaches again gets all output up to the snapshot before it, so it can bring its own screen there.
    this.batcher.flush();
    const snapshot: MirrorSnapshot = await this.mirror.snapshotAsync();
    this.flow.attach(paneId, snapshot.offset);
    if (Object.isNull(this.exit))
      this.redraw();
    return new TerminalAttachment(this.sessionId, snapshot.snapshot, snapshot.pending, snapshot.offset, this.size, this.mirror.title, this.cwd, this.exit, this.windowsPty,
      this.history.stored, snapshot.input, this.marksInput ? readCommands() : [], this.shellKind);
  }

  public anchorRunAsync(): Promise<MirrorLine> {
    const prompt: Promise<MirrorLine> | null = this.promptLine;
    return Object.isNull(prompt) ? this.mirror.anchorAsync(null) : prompt.then(t => this.mirror.anchorAsync(t));
  }

  public readRunLinesAsync(start: MirrorLine, end: MirrorLine | null, maximum: number): Promise<TerminalRunOutput> {
    return this.mirror.readLinesAsync(start, end, maximum);
  }

  public readLinesAsync(start: number, limit: number): Promise<TerminalLinePage> {
    return this.history.readAsync(start, limit);
  }

  public acknowledge(paneId: string, offset: number): void {
    this.flow.acknowledge(paneId, offset);
  }

  public setVisible(paneId: string, isVisible: boolean): void {
    this.flow.setVisible(paneId, isVisible);
  }

  public detach(paneId: string): void {
    this.flow.detach(paneId);
  }

  /** Begins the shell's end: it gets no input any more, also none that already waits. */
  public beginClose(): void {
    this.period++;
    this.startKeys.drop();
    this.terminal.close();
  }

  /** Gives the shell input again, when it lives on because its restart failed. */
  public reopen(): void {
    this.period++;
    this.terminal.reopen();
  }

  public async endAsync(): Promise<boolean> {
    this.beginClose();
    if (this.commands.hasMarks && !this.commands.isWaitingAtPrompt)
      await this.changes.waitUntilAsync(() => this.commands.isWaitingAtPrompt || this.hasExited, Resources.promptSettleMilliseconds, this.disposal.signal);
    return this.terminal.endAsync();
  }

  public restart(process: IPtyProcess, nonce: string | null, size: TerminalSize): void {
    this.period++;
    this.restartOffsets.push(this.text.endOffset);
    this.text.restart();
    this.commandPrompt?.stop();
    this.endsInput = false;
    this.wakeup?.stop();
    this.startKeys.drop();
    this.terminal = this.startTerminal(process);
    if (this.flow.isPaused)
      this.terminal.pause();
    this.scanner = Object.isNull(nonce) ? null : new MarkScanner(nonce);
    this.hasIntegration = !Object.isNull(nonce);
    this.hasPrompted = false;
    this.hasPromptEnd = false;
    this.commands = this.trackCommands();
    this.startKeys = this.keepStartKeys();
    this.options.reset();
    this.hasAnsweredOptions = false;
    this.isPromptNew = false;
    this.replacePromptLine(null);
    this.typedLines.clear();
    this.reportedCwd = null;
    this.promptFolder?.restart();
    this.printing = null;
    this.exit = null;
    this.size = size;
    this.mirror.resize(size);
    this.insert(Resources.restartReset + Resources.lineFeed.repeat(this.size.rows) + Resources.cursorHome, true);
  }

  public clear(): void {
    this.mirror.clear();
  }

  public writeNote(text: string): void {
    this.insert(TerminalSession.toNote(text));
  }

  public toSummary(folder: string, isAgentTerminal: boolean, isPanelTerminal: boolean, owner: string | null, opensTab: boolean,
    name: string | null, shellName: string | null, windowKey: string | null = null): TerminalSummary {
    return new TerminalSummary(this.sessionId, this.shellId, folder, this.mirror.title, this.exit, isAgentTerminal, isPanelTerminal, owner, opensTab,
      name, shellName, this.shellKind, this.hasIntegration, this.hasPrompted, windowKey);
  }

  public disposeAsync(): Promise<readonly unknown[]> {
    this.disposal.abort();
    this.startKeys.drop();
    this.wakeup?.stop();
    this.batcher.dispose();
    this.flow.dispose();
    this.mirror.dispose();
    return this.history.closeAsync();
  }

  public static toNote(text: string): string {
    return Resources.noteStyle + text.replace(Resources.controlCharacters, Resources.controlReplacement) + Resources.styleReset + Resources.noteLineBreak;
  }

  private receive(data: string): void {
    const marks: readonly ShellMark[] = this.scanner?.scan(data, this.receivedOffset) ?? [];
    const outputStart: number = this.batcher.end;
    this.batcher.append(data, this.endsInput ? [new TerminalInputMark(data.length, TerminalInputEdge.End)] : marks.flatMap(t => {
      const edge: TerminalInputEdge | null = this.readInputEdge(t);
      return Object.isNull(edge) ? [] : [new TerminalInputMark(t.offset - this.receivedOffset, edge)];
    }));
    this.endsInput = false;
    this.flow.produce(data.length);
    let position: number = 0;
    let mirrored: number = 0;
    for (const mark of marks) {
      const end: number = mark.offset - this.receivedOffset;
      this.text.append(data.slice(position, end));
      this.watchPrinting(data.slice(position, end));
      position = end;
      const edge: TerminalInputEdge | null = this.readInputEdge(mark);
      if (mark.kind === MarkKind.PromptStart || !Object.isNull(edge)) {
        this.mirror.write(data.slice(mirrored, end));
        mirrored = end;
      }
      if (mark.kind === MarkKind.PromptStart)
        this.replacePromptLine(this.mirror.anchorAsync(null));
      if (edge === TerminalInputEdge.Start)
        this.mirror.startInput();
      else if (edge === TerminalInputEdge.RightPrompt)
        this.mirror.markRightPrompt();
      else if (edge === TerminalInputEdge.End)
        this.endInput(mark.kind === MarkKind.OutputStart, mark.value);
      this.applyMark(new ShellMark(mark.kind, mark.value, this.text.endOffset, mark.values));
      if (mark.kind === MarkKind.CommandEnd || mark.kind === MarkKind.PromptStart) {
        this.idleAt = Date.now();
        this.text.endSecret();
      }
      if (mark.kind === MarkKind.OutputStart)
        this.startOutput(mark, outputStart + end);
    }
    this.mirror.write(data.slice(mirrored));
    this.text.append(data.slice(position));
    this.watchPrinting(data.slice(position));
    this.wakeup?.receive(data);
    this.receivedOffset += data.length;
    this.promptFolder?.receive();
    if (marks.some(t => TerminalSession.endsStart(t)))
      this.startKeys.release();
    this.changes.notify();
  }

  private followCommandPrompt(): CommandPromptLine {
    return new CommandPromptLine(this.mirror, () => this.readCommandPromptFolderAsync(),
      new CommandPromptLineReporter(this.sessionId, this.batcher, this.listener, () => this.endsInput = true));
  }

  private watchPrinting(data: string): void {
    if (Object.isNull(this.printing) || !this.printing.isVisible(data))
      return;
    this.printing = null;
    this.listener.onOutputPrinted(new TerminalReference(this.sessionId));
  }

  private startOutput(mark: ShellMark, offset: number): void {
    this.printing = new PrintedText();
    const enteredAt: number = Math.max(this.enteredAt ?? Date.now(), this.idleAt);
    this.enteredAt = null;
    this.listener.onOutputStarted(new TerminalCommandStart(this.sessionId, offset, enteredAt, TerminalSession.toCommand(mark.value)));
  }

  private replacePromptLine(line: Promise<MirrorLine> | null): void {
    const previous: Promise<MirrorLine> | null = this.promptLine;
    this.promptLine = line;
    void (line ?? Promise.resolve()).then(() => previous?.then(t => t.dispose()));
  }

  private trackCommands(): CommandTracker {
    return new CommandTracker((start, end) => this.text.readRange(start, end));
  }

  private insert(data: string, endsInput: boolean = false): void {
    const endInput: boolean = endsInput && this.marksInput;
    this.mirror.write(data);
    if (endInput)
      this.endInput(false, null);
    this.batcher.append(data, endInput ? [new TerminalInputMark(data.length, TerminalInputEdge.End)] : []);
    this.flow.produce(data.length);
    this.changes.notify();
  }

  private applyMark(mark: ShellMark): void {
    if (mark.kind === MarkKind.Options) {
      this.hasAnsweredOptions = true;
      this.options.answer(mark.values);
    }
    else if (mark.kind === MarkKind.OutputStart || mark.kind === MarkKind.PromptStart && this.isPromptNew)
      this.options.reset();
    if (mark.kind === MarkKind.CommandEnd || mark.kind === MarkKind.Property)
      this.isPromptNew = true;
    else if (mark.kind === MarkKind.PromptStart)
      this.isPromptNew = false;
    this.commands.apply(mark);
    this.settleTypedLines(mark);
    if (mark.kind === MarkKind.CommandEnd || mark.kind === MarkKind.PromptStart)
      this.printing = null;
    if (mark.kind === MarkKind.CommandEnd) {
      const exitCode: number | null = this.commands.lastCommand?.exitCode ?? null;
      this.listener.onCommandEnded(new TerminalCommandEnded(this.sessionId,
        !Object.isNull(exitCode) && exitCode >= ProtocolResources.minimumExitCode && exitCode <= ProtocolResources.maximumExitCode ? exitCode : null));
    }
    else if (mark.kind === MarkKind.PromptEnd) {
      this.hasPromptEnd = true;
      this.promptedAt = Date.now();
    }
    else if (mark.kind === MarkKind.PromptStart) {
      this.hasPrompted = true;
      this.promptedAt = null;
      this.listener.onPromptStarted(new TerminalReference(this.sessionId));
    }
    this.reportCwd(this.commands.cwd);
  }

  private reportCwd(cwd: string | null): void {
    if (Object.isNull(cwd) || cwd === this.reportedCwd || cwd.trim().length === 0 || cwd.length > ProtocolResources.maximumPathLength)
      return;
    this.reportedCwd = cwd;
    this.listener.onCwdChanged(new TerminalCwd(this.sessionId, cwd));
  }

  private settleTypedLines(mark: ShellMark): void {
    const command: TrackedCommand | null = mark.kind === MarkKind.OutputStart
      ? this.commands.runningCommand
      : mark.kind === MarkKind.CommandEnd ? this.commands.lastCommand : null;
    for (const line of this.typedLines) {
      if (!Object.isNull(command))
        line.command = command;
      else if (mark.kind === MarkKind.PromptStart)
        line.prompt(mark.offset);
      if (!line.isOpen)
        this.typedLines.delete(line);
    }
  }

  private startTerminal(process: IPtyProcess): PseudoTerminal {
    const terminal: PseudoTerminal = new PseudoTerminal(process, {
      onData: t => {
        if (this.terminal === terminal)
          this.receive(t);
      },
      onExit: t => {
        if (this.terminal === terminal)
          this.end(t);
      },
      onEndFailed: t => this.listener.onEndFailed(this.sessionId, FailureText.read(t)),
      onResizeUnasked: () => this.listener.onResizeUnasked(this.sessionId),
      onReleasingKeys: () => {
        if (this.terminal === terminal)
          this.wakeup?.beforeInput();
      }
    }, !Object.isNull(this.windowsPty), !Resources.resizeQuietShellIds.includes(this.shellId));
    return terminal;
  }

  private keepStartKeys(): StartKeys {
    // While the shell doesn't run yet, its process keeps all input in one order, and hands it over here once the shell runs.
    return new StartKeys(() => this.hasIntegration && !this.hasExited && !this.terminal.isKeepingInput, (keys, failed) => this.terminal.write(keys, failed),
      t => this.listener.onInputFailed(this.sessionId, FailureText.read(t)),
      () => void this.tellMissingMarksAsync());
  }

  /** Tells when no marked prompt follows an interrupt that didn't wait for one. */
  private async tellMissingMarksAsync(): Promise<void> {
    const { commands } = this;
    const { signal } = this.disposal;
    const isSettled = (): boolean => this.hasPromptEnd || this.hasExited || this.isClosing || this.commands !== commands || signal.aborted;
    await this.changes.waitUntilAsync(isSettled, Resources.integrationWaitMilliseconds, signal);
    if (commands.isLoaded)
      await this.changes.waitUntilAsync(isSettled, Resources.shellStartMilliseconds - Resources.integrationWaitMilliseconds, signal);
    if (!isSettled())
      this.listener.onMarksMissing(this.sessionId);
  }

  /** Whether an interrupt no longer takes the marks away: once a prompt is there, since one that comes while a shell gets its first prompt ready leaves it without them. */
  private static endsStart(mark: ShellMark): boolean {
    return mark.kind !== MarkKind.Loaded && mark.kind !== MarkKind.Property && mark.kind !== MarkKind.PromptStart;
  }

  private end(exitCode: number | null): void {
    this.startKeys.drop();
    this.wakeup?.stop();
    this.options.reset();
    this.batcher.flush();
    this.exit = new TerminalExit(exitCode, this.isClosing ? EndedBy.Close : EndedBy.Exit);
    this.listener.onExited(new TerminalExited(this.sessionId, this.exit));
    this.changes.notify();
  }

  private redraw(): void {
    if (this.size.rows < 2 || Object.isNull(this.terminal.pid))
      return;
    this.terminal.resize(new TerminalSize(this.size.columns, this.size.rows - 1));
    this.terminal.resize(this.size);
    this.watchResize();
  }

  private beforeInput(): void {
    if (!this.terminal.isHoldingKeys)
      this.wakeup?.beforeInput();
  }

  private watchResize(): void {
    if (this.commands.isWaitingAtPrompt)
      this.wakeup?.watch();
    else
      this.wakeup?.stop();
  }

  private endInput(startsCommand: boolean, command: string | null): void {
    const keep: ((command: string) => void) | null = startsCommand ? this.listener.expectCommand(Object.isNull(this.promptedAt) ? 0 : Date.now() - this.promptedAt) : null;
    void this.mirror
      .endInput()
      .then(t => {
        if (Object.isNull(keep) || Object.isNull(t))
          return;
        const started: string = TerminalSession.toCommand(command) ?? t;
        this.listener.onCommandStarted(new TerminalCommandStarted(this.sessionId, started));
        keep(started);
      })
      .catch((error: unknown) => this.listener.onFailed(this.sessionId, FailureText.read(error)));
  }

  private readInputEdge(mark: ShellMark): TerminalInputEdge | null {
    return this.marksInput ? TerminalSession.toInputEdge(mark.kind) : null;
  }

  private static toCommand(value: string | null): string | null {
    if (value?.startsWith(Resources.commandProperty) !== true)
      return null;
    const text: string = value.slice(Resources.commandProperty.length);
    const end: number = text.search(Resources.terminalSessionLineBreak);
    const command: string = (end < 0 ? text : text.slice(0, end)).trim().slice(0, ProtocolResources.maximumSuggestionLength).trim();
    return command.length === 0 ? null : command;
  }

  private static toInputEdge(kind: MarkKind): TerminalInputEdge | null {
    switch (kind) {
      case MarkKind.PromptEnd:
        return TerminalInputEdge.Start;
      case MarkKind.RightPrompt:
        return TerminalInputEdge.RightPrompt;
      case MarkKind.ContinuationEnd:
        return TerminalInputEdge.Continuation;
      case MarkKind.Property:
      case MarkKind.Options:
      case MarkKind.RightPromptEnd:
        return null;
      default:
        return TerminalInputEdge.End;
    }
  }
}
