/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ForegroundProcess } from "@noldova/desktop.runtime";
import { EndedBy, Resources as ProtocolResources, TerminalCommandStep, TerminalLine, TerminalLinePage, TerminalTextStyle, TerminalAttachment, TerminalCommandEnded, TerminalCommandRow, TerminalCommandStart, TerminalCommandStarted, TerminalCwd, TerminalExit, TerminalExited, TerminalInputEdge, TerminalInputMark, TerminalInputPart, TerminalOutput, TerminalPaneReference, TerminalReference, TerminalScreen, TerminalShellKind, TerminalSize, TerminalSummary, TerminalTitle, type TerminalCommandRecorded, type TerminalRunOutput, type WindowsPty } from "@noldova/terminal.protocol";

import type { InputState } from "../enums/input-state.ts";
import { MarkKind } from "../enums/mark-kind.ts";
import type { IPtyProcess } from "../interfaces/i-pty-process.ts";
import type { ITerminalSessionListener } from "../interfaces/i-terminal-session-listener.ts";
import type { EnteredInput } from "../models/entered-input.ts";
import type { KeptMark, KeptText } from "../models/kept-text.ts";
import type { ListedCommand } from "../models/listed-command.ts";
import type { MirrorLine } from "../models/mirror-line.ts";
import type { MirrorOutput } from "../models/mirror-output.ts";
import type { MirrorSnapshot } from "../models/mirror-snapshot.ts";
import { ShellMark } from "../models/shell-mark.ts";
import { ShellOptionsReply } from "../models/shell-options-reply.ts";
import type { TerminalHistoryPaths } from "../models/terminal-history-paths.ts";
import type { TrackedCommand } from "../models/tracked-command.ts";
import { TypedLine } from "../models/typed-line.ts";
import type { TypedPlace } from "../models/typed-place.ts";
import { Resources } from "../resources.ts";
import { ChangeSignal } from "./change-signal.ts";
import { CommandPromptFolder } from "./command-prompt-folder.ts";
import { CommandPromptLineReporter } from "./command-prompt-line-reporter.ts";
import { CommandPromptLine } from "./command-prompt-line.ts";
import { ClearMark } from "./clear-mark.ts";
import { CommandTracker } from "./command-tracker.ts";
import { FailureText } from "./failure-text.ts";
import { FlowController } from "./flow-controller.ts";
import { MarkScanner } from "./mark-scanner.ts";
import { KeptLineEncoder } from "./kept-line-encoder.ts";
import type { KeptOutput } from "./kept-output.ts";
import { OutputBatcher } from "./output-batcher.ts";
import { OutputLog } from "./output-log.ts";
import { PrintedText } from "./printed-text.ts";
import { PseudoTerminal } from "./pseudo-terminal.ts";
import { ResizeWakeup } from "./resize-wakeup.ts";
import { ShellOptionsQueue } from "./shell-options-queue.ts";
import { TerminalHistory } from "./terminal-history.ts";
import { TerminalMirror } from "./terminal-mirror.ts";
import { TypedLineWatch } from "./typed-line-watch.ts";

export class TerminalSession {
  private static readonly keepMilliseconds: number = 2_000;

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
  private isClosing: boolean = false;
  private endsInput: boolean = false;
  private receivedOffset: number = 0;
  private reportedCwd: string | null = null;
  private readonly typedLines: Set<TypedLine> = new Set<TypedLine>();
  private readonly restartOffsets: number[] = [];
  private readonly recorded: Map<number, TerminalCommandRecorded> = new Map<number, TerminalCommandRecorded>();
  private readonly options: ShellOptionsQueue = new ShellOptionsQueue();
  private isPromptNew: boolean = false;
  private enteredAt: number | null = null;
  private idleAt: number = 0;
  private printing: PrintedText | null = null;
  private hasAnsweredOptions: boolean = false;
  private replayEnd: number = 0;
  private clearedOffset: number | null = null;
  private readonly received: ClearMark = new ClearMark();
  private replayedStart: number | null = null;
  private readonly replayedCommands: number[] = [];
  private readonly disposal: AbortController = new AbortController();
  private keeping: NodeJS.Timeout | null = null;
  private isKept: boolean = false;
  private readonly typedLine: TypedLineWatch = new TypedLineWatch(t => this.mirror.readLinesToCursorAsync(t));

  public readonly sessionId: string;
  public readonly shellId: string;
  public commands: CommandTracker = this.trackCommands();
  public readonly text: OutputLog;
  public readonly changes: ChangeSignal = new ChangeSignal();
  public hasIntegration: boolean;
  public hasPrompted: boolean = false;
  public isElevated: boolean = false;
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
    this.scanner = this.createScanner(nonce);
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
      onParsed: t => {
        this.flow.acknowledgeMirror(t, this.history.backlog);
        this.keepLater();
      },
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
      onResume: () => this.terminal.resume(),
      onStalled: t => this.listener.onDetached(new TerminalPaneReference(this.sessionId, t))
    });
    this.wakeup = !Object.isNull(windowsPty) && shellKind === TerminalShellKind.Bash ? new ResizeWakeup(t => this.terminal.write(t)) : null;
    this.commandPrompt = marksInput && shellKind === TerminalShellKind.CommandPrompt ? this.followCommandPrompt() : null;
    this.terminal = this.startTerminal(process);
  }

  public get pid(): number | null {
    return this.terminal.pid;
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

  public get isAwaitingSecret(): boolean {
    return !this.commands.isAtPrompt && this.text.isAwaitingSecret;
  }

  public get receivedLength(): number {
    return this.receivedOffset;
  }

  /** Whether the last line asks for a secret, also when the shell's marks say that it's at its prompt. */
  public get looksHidden(): boolean {
    return this.text.isAwaitingSecret;
  }

  /** Whether something typed stands here that wasn't entered yet. */
  public get isLineBegun(): boolean {
    return this.typedLine.isBegun;
  }

  /** Writes what the person typed, and gives out their line for others once it's entered and was seen; see {@link TypedLineWatch}. */
  public writeSharedAsync(data: string, receivers: number, readStateAsync: () => Promise<InputState>): Promise<EnteredInput> {
    const entered: Promise<EnteredInput> = this.typedLine.typeAsync(data, receivers, this.looksHidden, readStateAsync);
    this.writeKeys(data, true, true);
    return entered;
  }

  public write(data: string, isKey: boolean = true, isPerson: boolean = false): void {
    if (isKey)
      this.typedLine.follow(data);
    this.writeKeys(data, isKey, isPerson);
  }

  private writeKeys(data: string, isKey: boolean, isPerson: boolean): void {
    if (isKey) {
      this.options.cancel();
      this.promptFolder?.type(data);
    }
    this.beforeInput();
    for (let lines = data.replace(Resources.bracketedPastes, String.empty).split(Resources.lineBreaks).length - 1; lines > 0; lines--) {
      if (!this.hasIntegration)
        this.mirror.use();
      this.commands.enterLine();
      this.enteredAt = Date.now();
    }
    this.commandPrompt?.type(data, isPerson);
    this.terminal.write(data);
  }

  public sendFolder(keys: string, folder: string): void {
    this.options.cancel();
    this.beforeInput();
    this.terminal.write(`${keys}${Buffer.from(folder).toString(Resources.folderEncoding)}${Resources.enterKey}`);
  }

  public typeLine(text: string): TypedLine {
    const line: TypedLine = new TypedLine(this.text.endOffset, text);
    this.typedLines.add(line);
    this.write(text + Resources.enterKey);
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

  public async askOptionsAsync(keys: string): Promise<ShellOptionsReply> {
    if (!this.hasIntegration ||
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
      this.write(Resources.tabKey);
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

  public async attachAsync(paneId: string, commands: readonly string[]): Promise<TerminalAttachment> {
    const snapshot: MirrorSnapshot = await this.mirror.snapshotAsync();
    this.flow.attach(paneId, snapshot.offset);
    if (Object.isNull(this.exit))
      this.redraw();
    return new TerminalAttachment(this.sessionId, snapshot.snapshot, snapshot.pending, snapshot.offset, snapshot.size, this.mirror.title, this.cwd, this.exit, this.windowsPty,
      this.history.stored, snapshot.input, this.marksInput ? commands : [], this.shellKind, snapshot.commandRows.flatMap(t => {
        const recorded: TerminalCommandRecorded | undefined = this.recorded.get(t.offset);
        return Object.isUndefined(recorded) ? [] : [new TerminalCommandRow(t.rowsAbove, recorded)];
      }), snapshot.places);
  }

  public record(recorded: TerminalCommandRecorded): void {
    this.recorded.delete(recorded.offset);
    this.recorded.set(recorded.offset, recorded);
    for (const oldest of [...this.recorded.keys()].slice(0, -ProtocolResources.maximumCommandRows))
      this.recorded.delete(oldest);
  }

  public anchorRunAsync(): Promise<MirrorLine> {
    const prompt: Promise<MirrorLine> | null = this.promptLine;
    return Object.isNull(prompt) ? this.mirror.anchorAsync(null) : prompt.then(t => this.mirror.anchorAsync(t));
  }

  public readRunLinesAsync(start: MirrorLine, end: MirrorLine | null, maximum: number): Promise<TerminalRunOutput> {
    return this.mirror.readLinesAsync(start, end, maximum);
  }

  public async readLinesAsync(start: number, limit: number): Promise<TerminalLinePage> {
    const page: TerminalLinePage = await this.history.readAsync(start, limit);
    return new TerminalLinePage(page.start, page.lines, page.stored, this.mirror.placesOfStored(page.start, page.lines.length));
  }

  public listCommandsAsync(): Promise<readonly ListedCommand[]> {
    return this.mirror.listCommandsAsync();
  }

  /** The command before or after another one, or before or from a line, with its own line, counted as the stored lines are. */
  public async findCommandAsync(commandId: number | null, line: number, isUp: boolean): Promise<{ commandId: number; line: number } | null> {
    const found: { commandId: number; line: number } | null = await this.mirror.findCommandAsync(commandId, line, isUp);
    return Object.isNull(found) || found.line < this.history.stored.start ? null : found;
  }

  /**
   * Reads a part of what a command printed, from its line `start` on: the text, the line the next part starts at, or null after the last one,
   * and whether lines of this part are no longer kept.
   */
  public async readCommandOutputAsync(commandId: number, start: number): Promise<{ text: string; next: number | null; isCut: boolean }> {
    const output: MirrorOutput | null = await this.mirror.readOutputAsync(commandId, start, ProtocolResources.maximumPageLines);
    if (Object.isNull(output))
      return { text: String.empty, next: null, isCut: true };
    const page: TerminalLinePage | null = Object.isNull(output.stored) ? null
      : output.stored + output.count <= this.history.stored.start ? new TerminalLinePage(this.history.stored.start, [], this.history.stored)
        : await this.history.readAsync(Math.max(0, output.stored), output.count - Math.max(0, -output.stored));
    const lines: TerminalLine[] = [...page?.lines ?? output.lines];
    const last: TerminalLine | undefined = output.isLast ? lines.at(-1) : undefined;
    const texts: string[] = lines.map((t, index) => (t.isWrapped || start + index === 0 ? String.empty : Resources.lineFeed) + t.text);
    if (!Object.isUndefined(last) && this.shellKind === TerminalShellKind.Zsh)
      texts.push((texts.pop() ?? String.empty).slice(0, -TerminalSession.endMarkLength(last) || undefined));
    else if (!Object.isUndefined(last) && !Object.isNull(output.lastLength))
      texts.push((texts.pop() ?? String.empty).slice(0, Math.min(0, output.lastLength - last.text.length) || undefined));
    return { text: texts.join(String.empty), next: output.isLast ? null : start + output.count, isCut: lines.length < output.count };
  }

  /** Where output ends without a line break, zsh prints an inverse % or # of its own and fills the row with spaces; the length of both. */
  private static endMarkLength(line: TerminalLine): number {
    const end: number = line.text.trimEnd().length;
    let from: number = 0;
    for (const run of line.runs) {
      if (from + 1 === end && run.length === 1 && (run.style & TerminalTextStyle.Inverse) !== 0 && Resources.endMarks.includes(line.text.charAt(from)))
        return line.text.length - from;
      from += run.length;
    }
    return 0;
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

  public async endAsync(): Promise<boolean> {
    this.isClosing = true;
    if (this.commands.hasMarks && !this.commands.isWaitingAtPrompt)
      await this.changes.waitUntilAsync(() => this.commands.isWaitingAtPrompt || this.hasExited, Resources.promptSettleMilliseconds, this.disposal.signal);
    return this.terminal.endAsync();
  }

  public restart(process: IPtyProcess, nonce: string | null, size: TerminalSize, isElevated: boolean = false): void {
    this.restartOffsets.push(this.text.endOffset);
    this.text.endSecret();
    this.typedLine.end();
    this.commandPrompt?.stop();
    this.endsInput = false;
    this.wakeup?.stop();
    this.terminal = this.startTerminal(process);
    if (this.flow.isPaused)
      this.terminal.pause();
    this.scanner = this.createScanner(nonce);
    this.hasIntegration = !Object.isNull(nonce);
    this.hasPrompted = false;
    this.isElevated = isElevated;
    // Nothing of a tab that ran as administrator is kept.
    if (isElevated) {
      this.isKept = false;
      this.mirror.stopKeeping(true);
    }
    this.commands = this.trackCommands();
    this.options.reset();
    this.hasAnsweredOptions = false;
    this.isPromptNew = false;
    this.replacePromptLine(null);
    this.typedLines.clear();
    this.received.reset();
    this.reportedCwd = null;
    this.promptFolder?.restart();
    this.printing = null;
    this.exit = null;
    this.isClosing = false;
    this.size = size;
    this.mirror.resize(size);
    this.insert(Resources.restartReset + Resources.lineFeed.repeat(this.size.rows) + Resources.cursorHome, true);
  }

  /** Keeps the text for the next start, after drawing what was kept before this one, with a note below it. */
  public keepIn(output: KeptOutput, old: KeptText | null, note: string): ReadonlyMap<number, number> {
    this.mirror.keepIn(output);
    const places: Map<number, number> = new Map<number, number>();
    if (!Object.isNull(old))
      this.drawOld(old, note, places);
    this.isKept = true;
    return places;
  }

  /** What stands here isn't kept until {@link use}. */
  public startUnused(): void {
    this.mirror.startUnused(String.empty);
  }

  public use(): void {
    this.mirror.use();
  }

  /** Runs before the shell is ended, so that the text is kept as the person left it. */
  public async keepLastAsync(): Promise<void> {
    if (!this.isKept)
      return;
    this.cancelKeeping();
    this.isKept = false;
    if (!this.text.isAwaitingSecret)
      await this.mirror.keepAsync(true);
    this.mirror.stopKeeping(false);
  }

  /** Gives the mark of the place in the output, for a replay. */
  public clear(): string {
    this.mirror.clear();
    return this.received.toText();
  }

  public writeNote(text: string): void {
    this.insert(TerminalSession.toNote(text));
  }

  public toSummary(folder: string, isAgentTerminal: boolean, isPanelTerminal: boolean, owner: string | null, opensTab: boolean,
    name: string | null, shellName: string | null, windowKey: string | null): TerminalSummary {
    return new TerminalSummary(this.sessionId, this.shellId, folder, this.mirror.title, this.exit, isAgentTerminal, isPanelTerminal, owner, opensTab,
      name, shellName, this.shellKind, this.hasIntegration, this.hasPrompted, this.isElevated, windowKey);
  }

  public disposeAsync(): Promise<readonly unknown[]> {
    this.disposal.abort();
    this.cancelKeeping();
    this.isKept = false;
    this.wakeup?.stop();
    this.batcher.dispose();
    this.flow.dispose();
    this.mirror.dispose();
    return this.history.closeAsync();
  }

  public static toNote(text: string): string {
    return Resources.noteStyle + text.replace(Resources.controlCharacters, Resources.controlReplacement) + Resources.styleReset + Resources.noteLineBreak;
  }

  public expectReplay(length: number, clearedAt: number | null = null): void {
    this.clearedOffset = Object.isNull(clearedAt) ? null : this.receivedOffset + clearedAt;
    this.replayEnd = this.receivedOffset + length;
    this.typedLine.doubt();
  }

  private receive(data: string): void {
    const cleared: number = (this.clearedOffset ?? 0) - this.receivedOffset;
    if (!Object.isNull(this.clearedOffset) && cleared <= data.length) {
      this.clearedOffset = null;
      this.receive(data.slice(0, cleared));
      this.mirror.clear();
      this.receive(data.slice(cleared));
      return;
    }
    this.received.append(data);
    const marks: readonly ShellMark[] = this.scanner?.scan(data, this.receivedOffset) ?? [];
    const outputStart: number = this.batcher.end;
    this.batcher.append(data, this.endsInput ? [new TerminalInputMark(data.length, TerminalInputEdge.End)] : marks.flatMap(t => {
      const edge: TerminalInputEdge | null = this.readInputEdge(t);
      return Object.isNull(edge) ? [] : [new TerminalInputMark(t.offset - this.receivedOffset, edge, null, TerminalSession.toStep(t.kind), TerminalSession.exitCodeOf(t))];
    }));
    this.endsInput = false;
    this.flow.produce(data.length);
    let position: number = 0;
    let mirrored: number = 0;
    for (const mark of marks) {
      const end: number = mark.offset - this.receivedOffset;
      const isReplayed: boolean = mark.offset <= this.replayEnd;
      const startedAt: number = Date.now();
      this.text.append(data.slice(position, end));
      this.watchPrinting(data.slice(position, end));
      position = end;
      const edge: TerminalInputEdge | null = this.readInputEdge(mark);
      if (mark.kind === MarkKind.PromptStart || !Object.isNull(edge)) {
        this.writeMirror(data, mirrored, end);
        mirrored = end;
      }
      if (mark.kind === MarkKind.PromptStart)
        this.startPrompt();
      if (edge === TerminalInputEdge.Start)
        this.mirror.startInput();
      else if (edge === TerminalInputEdge.RightPrompt)
        this.mirror.markRightPrompt();
      else if (edge === TerminalInputEdge.Continuation)
        this.mirror.continueInput();
      else if (edge === TerminalInputEdge.End) {
        this.mirror.markCommand(outputStart + end);
        if (mark.kind === MarkKind.OutputStart)
          this.mirror.startCommand(outputStart + end, TerminalSession.isHidden(mark.value) ? null : TerminalSession.toCommand(mark.value), isReplayed ? null : startedAt,
            TerminalSession.isHidden(mark.value));
        else if (mark.kind === MarkKind.CommandEnd)
          this.mirror.endCommand(TerminalSession.exitCodeOf(mark), isReplayed ? null : Date.now());
        this.endInput(mark.kind === MarkKind.OutputStart && !isReplayed, mark.value);
      }
      this.applyMark(new ShellMark(mark.kind, mark.value, this.text.endOffset, mark.values), isReplayed);
      if (mark.kind === MarkKind.CommandEnd || mark.kind === MarkKind.PromptStart) {
        this.idleAt = Date.now();
        this.text.endSecret();
      }
      if (mark.kind === MarkKind.OutputStart && isReplayed)
        this.replayedStart = outputStart + end;
      else if (mark.kind === MarkKind.OutputStart)
        this.startOutput(mark, outputStart + end, startedAt);
    }
    this.writeMirror(data, mirrored, data.length);
    this.text.append(data.slice(position));
    this.watchPrinting(data.slice(position));
    this.wakeup?.receive(data);
    const wasReplaying: boolean = this.receivedOffset < this.replayEnd;
    this.receivedOffset += data.length;
    if (wasReplaying && this.receivedOffset >= this.replayEnd)
      this.listener.onReplayRead(this.sessionId, [...this.replayedCommands]);
    this.promptFolder?.receive();
    this.typedLine.receive();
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

  private startOutput(mark: ShellMark, offset: number, startedAt: number): void {
    this.printing = new PrintedText();
    const enteredAt: number = Math.max(this.enteredAt ?? Date.now(), this.idleAt);
    this.enteredAt = null;
    this.listener.onOutputStarted(new TerminalCommandStart(this.sessionId, offset, enteredAt, TerminalSession.toCommand(mark.value)), startedAt,
      TerminalSession.isHidden(mark.value));
  }

  private startPrompt(): void {
    this.replacePromptLine(this.mirror.anchorAsync(null));
    this.mirror.startPrompt();
  }

  private drawOld(old: KeptText, note: string, places: Map<number, number>): void {
    let text: string = String.empty;
    const draw: () => void = () => {
      this.mirror.write(text, true);
      this.batcher.skip(text.length);
      this.flow.produce(text.length);
      text = String.empty;
    };
    let line: Extract<KeptMark, { kind: "Line" }> | null = null;
    let hasLine: boolean = false;
    for (const record of old.records) {
      let read: TerminalLine | null = null;
      try {
        read = Object.isUndefined(record.line) ? null : TerminalLine.fromJson(record.line);
      }
      catch {
        continue;
      }
      if (hasLine && read?.isWrapped !== true) {
        text += Resources.noteLineBreak;
        hasLine = false;
      }
      for (const mark of record.marks ?? []) {
        draw();
        if (mark.kind === "Line") {
          line = mark;
          this.mirror.startInput();
        }
        else if (mark.kind === "End")
          this.mirror.endCommand(mark.exitCode, mark.endedAt);
        else if (mark.kind === "Output" && !Object.isNull(line)) {
          this.mirror.markCommand(this.batcher.end);
          this.mirror.restoreCommand(this.batcher.end, line.text, line.startedAt, TerminalSession.toTyped(line));
          if (!Object.isNull(line.startedAt))
            places.set(line.startedAt, this.batcher.end);
          line = null;
        }
      }
      if (!Object.isNull(read)) {
        text += KeptLineEncoder.encode(read);
        hasLine = true;
      }
    }
    if (hasLine)
      text += Resources.noteLineBreak;
    draw();
    this.mirror.endCommand(null, old.header.savedAt);
    this.mirror.startUnused(note);
    text = Resources.noteLineBreak + TerminalSession.toNote(note) + Resources.noteLineBreak;
    draw();
  }

  /** Waits a moment, so that a busy terminal is written now and then only. While a password is asked for, nothing is. */
  private keepLater(): void {
    if (!this.isKept || !Object.isNull(this.keeping))
      return;
    this.keeping = setTimeout(() => {
      this.keeping = null;
      if (this.text.isAwaitingSecret)
        this.keepLater();
      else
        void this.mirror.keepAsync(false);
    }, TerminalSession.keepMilliseconds).unref();
  }

  private cancelKeeping(): void {
    if (!Object.isNull(this.keeping))
      clearTimeout(this.keeping);
    this.keeping = null;
  }

  private replacePromptLine(line: Promise<MirrorLine> | null): void {
    const previous: Promise<MirrorLine> | null = this.promptLine;
    this.promptLine = line;
    void (line ?? Promise.resolve()).then(() => previous?.then(t => t.dispose()));
  }

  private createScanner(nonce: string | null): MarkScanner | null {
    return Object.isNull(nonce) ? null : new MarkScanner(nonce);
  }

  private writeMirror(data: string, start: number, end: number): void {
    const replayed: number = Math.min(Math.max(this.replayEnd - this.receivedOffset, start), end);
    if (replayed > start)
      this.mirror.write(data.slice(start, replayed), true);
    // A line can be over within one piece of output, so it's read before each line break while it matters, and a paste before the cursor goes up from it, too.
    let from: number = replayed;
    for (let index: number = replayed; this.typedLine.isWaiting && index < end; index++) {
      const isFeed: boolean = data[index] === Resources.lineFeed;
      if (!isFeed && data[index] !== Resources.enterKey && !(this.typedLine.isPasteWaiting && data.startsWith(Resources.cursorUp, index)))
        continue;
      this.mirror.write(data.slice(from, index));
      this.typedLine.receive();
      if (isFeed)
        this.typedLine.leaveLine();
      from = index;
    }
    if (end > from || start === end)
      this.mirror.write(data.slice(from, end));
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

  private applyMark(mark: ShellMark, isReplayed: boolean): void {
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
    if (mark.kind === MarkKind.CommandEnd && isReplayed) {
      if (!Object.isNull(this.replayedStart))
        this.replayedCommands.push(this.replayedStart);
      this.replayedStart = null;
    }
    else if (mark.kind === MarkKind.CommandEnd) {
      const exitCode: number | null = this.commands.lastCommand?.exitCode ?? null;
      this.listener.onCommandEnded(new TerminalCommandEnded(this.sessionId,
        !Object.isNull(exitCode) && exitCode >= ProtocolResources.minimumExitCode && exitCode <= ProtocolResources.maximumExitCode ? exitCode : null));
    }
    else if (mark.kind === MarkKind.PromptStart) {
      this.hasPrompted = true;
      if (!isReplayed)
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

  private end(exitCode: number | null): void {
    this.wakeup?.stop();
    this.options.reset();
    this.batcher.flush();
    // The command that ended the shell, such as exit, gets no mark of its own.
    this.mirror.endCommand(null, Date.now());
    this.typedLine.end();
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
    void this.mirror
      .endInput()
      .then(t => {
        if (startsCommand && !Object.isNull(t))
          this.listener.onCommandStarted(new TerminalCommandStarted(this.sessionId, TerminalSession.toCommand(command) ?? t));
      })
      .catch((error: unknown) => this.listener.onFailed(this.sessionId, FailureText.read(error)));
  }

  private readInputEdge(mark: ShellMark): TerminalInputEdge | null {
    return this.marksInput ? TerminalSession.toInputEdge(mark.kind) : null;
  }

  /** A line typed with a space before it: shells and people use it for what nothing should remember. */
  private static isHidden(value: string | null): boolean {
    return value?.startsWith(Resources.commandProperty) === true && Resources.terminalMirrorLeadingWhiteSpace.test(value.slice(Resources.commandProperty.length));
  }

  /** Null when the file doesn't say it, or nothing that can be. */
  private static toTyped(line: Extract<KeptMark, { kind: "Line" }>): TypedPlace | null {
    try {
      return Object.isUndefined(line.parts) || line.parts.length === 0
        ? null
        : { parts: line.parts.map(([t, column]) => new TerminalInputPart(t, column)), rightPrompt: Number.isSafeInteger(line.rightPrompt) ? line.rightPrompt ?? null : null };
    }
    catch {
      return null;
    }
  }

  private static toCommand(value: string | null): string | null {
    if (value?.startsWith(Resources.commandProperty) !== true)
      return null;
    const text: string = value.slice(Resources.commandProperty.length);
    const end: number = text.search(Resources.terminalSessionLineBreak);
    const command: string = (end < 0 ? text : text.slice(0, end)).trim().slice(0, ProtocolResources.maximumSuggestionLength).trim();
    return command.length === 0 ? null : command;
  }

  private static toStep(kind: MarkKind): TerminalCommandStep | null {
    return kind === MarkKind.OutputStart ? TerminalCommandStep.Start : kind === MarkKind.CommandEnd ? TerminalCommandStep.End : null;
  }

  private static exitCodeOf(mark: ShellMark): number | null {
    if (mark.kind !== MarkKind.CommandEnd || Object.isNull(mark.value) || !Resources.commandTrackerExitCode.test(mark.value))
      return null;
    const exitCode: number = Number.parseInt(mark.value, Resources.decimalRadix);
    return exitCode >= ProtocolResources.minimumExitCode && exitCode <= ProtocolResources.maximumExitCode ? exitCode : null;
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
