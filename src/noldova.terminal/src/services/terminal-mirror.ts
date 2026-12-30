/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources, TerminalInputPart, TerminalInputStart, TerminalRunOutput, TerminalSize, type TerminalCommandPlace, type TerminalLine } from "@noldova/terminal.protocol";
import { SerializeAddon } from "@xterm/addon-serialize";
import type { IBuffer, IBufferCell, IBufferLine, IDisposable, IMarker, Terminal as XtermTerminal } from "@xterm/headless";

import type { ITerminalMirrorListener } from "../interfaces/i-terminal-mirror-listener.ts";
import { CursorLine } from "../models/cursor-line.ts";
import { MirrorCommandRow } from "../models/mirror-command-row.ts";
import type { ListedCommand } from "../models/listed-command.ts";
import type { MirrorCommand } from "../models/mirror-command.ts";
import { MirrorLine } from "../models/mirror-line.ts";
import { MirrorOutput } from "../models/mirror-output.ts";
import { MirrorSnapshot } from "../models/mirror-snapshot.ts";
import type { TypedPlace } from "../models/typed-place.ts";
import { Resources } from "../resources.ts";
import { BufferRows } from "./buffer-rows.ts";
import { EscapeSequenceTracker } from "./escape-sequence-tracker.ts";
import { MirrorCommands } from "./mirror-commands.ts";
import type { KeptOutput } from "./kept-output.ts";
import { OutputKeeper } from "./output-keeper.ts";
import type { TerminalHistory } from "./terminal-history.ts";
import { TerminalLineReader } from "./terminal-line-reader.ts";
import { XtermHeadlessLoader } from "./xterm-headless-loader.ts";

export class TerminalMirror {
  private readonly terminal: XtermTerminal;
  private readonly serializer: SerializeAddon;
  private readonly tracker: EscapeSequenceTracker = new EscapeSequenceTracker();
  private readonly history: TerminalHistory;
  private readonly reader: TerminalLineReader;
  private readonly listener: ITerminalMirrorListener;
  private readonly anchors: Map<MirrorLine, IMarker> = new Map<MirrorLine, IMarker>();
  private readonly commandRows: Map<number, IMarker> = new Map<number, IMarker>();
  private readonly commands: MirrorCommands;
  private writtenOffset: number = 0;
  private removedLines: number = 0;
  private currentTitle: string = String.empty;
  private oldest: TerminalLine | null = null;
  private oldestMarker: IMarker | null = null;
  private inputStart: IMarker | undefined = undefined;
  private inputColumn: number = 0;
  private rightPrompt: number | null = null;
  private continuations: TerminalInputPart[] = [];
  private isDisposed: boolean = false;
  private keeper: OutputKeeper | null = null;
  private replayedWrites: number = 0;
  /** The latest rows that a line went on to by itself and that were then cleared, as zsh does, with which the emulator forgets that they continue the row above. Each counts only while the row above reads as it did then, however the cursor moved since. */
  private readonly wrapped: Map<IMarker, string> = new Map<IMarker, string>();

  public constructor(size: TerminalSize, history: TerminalHistory, listener: ITerminalMirrorListener) {
    this.history = history;
    this.listener = listener;
    this.terminal = XtermHeadlessLoader.createTerminal({ allowProposedApi: true, cols: size.columns, rows: size.rows, scrollback: Resources.scrollback });
    this.commands = new MirrorCommands(this.terminal, () => this.removedLines);
    this.serializer = new SerializeAddon();
    this.terminal.loadAddon(this.serializer);
    this.reader = new TerminalLineReader(this.terminal.buffer.normal.getNullCell());
    this.terminal.onData(t => {
      if (this.replayedWrites === 0)
        this.listener.onReply(t);
    });
    this.terminal.onTitleChange(t => this.changeTitle(t));
    this.terminal.buffer.onBufferChange(t => this.listener.onScreenChanged(t.type !== Resources.normalBufferType));
    this.terminal.onScroll(() => this.capture());
    // A line break into a row starts a line of its own there.
    this.terminal.onLineFeed(() => this.forgetWraps((t, row) => t === row));
    this.terminal.parser.registerCsiHandler({ final: Resources.eraseInDisplayFinal }, t => this.eraseSaved(t));
    this.terminal.parser.registerCsiHandler({ final: Resources.eraseInDisplayFinal }, t => this.keepWrap(t, true));
    this.terminal.parser.registerCsiHandler({ final: Resources.eraseInLineFinal }, t => this.keepWrap(t, false));
    this.terminal.parser.registerCsiHandler({ prefix: Resources.privatePrefix, final: Resources.eraseInDisplayFinal }, t => this.eraseSaved(t));
    this.terminal.parser.registerEscHandler({ final: Resources.fullResetFinal }, () => this.reset());
  }

  public get title(): string {
    return this.currentTitle;
  }

  public write(data: string, isReplayed: boolean = false): void {
    this.writtenOffset += data.length;
    this.tracker.track(data);
    const offset: number = this.writtenOffset;
    if (isReplayed)
      this.replayedWrites++;
    this.terminal.write(data, () => {
      if (isReplayed)
        this.replayedWrites--;
      this.listener.onParsed(offset);
    });
  }

  /** Writes the text for the next start from now on. */
  public keepIn(output: KeptOutput): void {
    this.keeper = new OutputKeeper(this.terminal, this.reader, this.commands, () => this.removedLines, output);
  }

  public keepAsync(isClosed: boolean): Promise<void> {
    return new Promise<void>(resolve => {
      if (this.isDisposed || Object.isNull(this.keeper)) {
        resolve();
        return;
      }
      this.terminal.write(String.empty, () => {
        if (!this.isDisposed)
          this.keeper?.save(isClosed);
        resolve();
      });
    });
  }

  public stopKeeping(removes: boolean): void {
    if (removes)
      this.keeper?.clear();
    this.keeper?.close();
    this.keeper = null;
  }

  public startPrompt(): void {
    this.terminal.write(String.empty, () => this.keeper?.startPrompt());
  }

  /** What follows is only a new shell nobody used yet. */
  public startUnused(note: string): void {
    this.terminal.write(String.empty, () => this.keeper?.startUnused(note));
  }

  public use(): void {
    this.terminal.write(String.empty, () => this.keeper?.use());
  }

  /** Marks a command from before the restart: {@link startInput} ran where its line starts, and the mirror drew up to its output. */
  public restoreCommand(id: number, text: string | null, startedAt: number | null, typed: TypedPlace | null = null): void {
    this.terminal.write(String.empty, () => {
      const start: IMarker | undefined = this.inputStart;
      if (!Object.isUndefined(start) && !start.isDisposed)
        this.commands.start(id, start.line, text, startedAt, false, typed ?? this.findTyped(start.line, text));
      start?.dispose();
      this.inputStart = undefined;
    });
  }

  /** Empties the terminal down to the line the cursor is on, as a window does. */
  public clear(): void {
    this.terminal.write(String.empty, () => {
      const buffer: IBuffer = this.terminal.buffer.active;
      if (this.isDisposed || buffer.type !== Resources.normalBufferType)
        return;
      const cursor: number = buffer.baseY + buffer.cursorY;
      const isInput: boolean = this.inputStart?.isDisposed === false && this.inputStart.line === cursor;
      const isAtPrompt: boolean = this.keeper?.isAtPrompt === true;
      this.releaseOldest();
      this.removedLines += cursor;
      this.commands.forgetBefore(this.removedLines);
      this.terminal.clear();
      this.forgetStored();
      this.inputStart = isInput ? this.terminal.registerMarker(0) : undefined;
      if (isAtPrompt)
        this.keeper?.startPrompt();
    });
  }

  public resize(size: TerminalSize): void {
    this.terminal.write(String.empty, () => this.resizeNow(size));
  }

  public snapshotAsync(): Promise<MirrorSnapshot> {
    const offset: number = this.writtenOffset;
    const pending: string = this.tracker.pending;
    return new Promise<MirrorSnapshot>(resolve => this.terminal.write(String.empty, () => resolve(new MirrorSnapshot(this.serializer.serialize({ scrollback: Resources.scrollback }), pending, offset,
      new TerminalSize(this.terminal.cols, this.terminal.rows), this.readInputStart(), this.readCommandRows(), this.readPlaces()))));
  }

  public markCommand(offset: number): void {
    this.terminal.write(String.empty, () => {
      const buffer: IBuffer = this.terminal.buffer.active;
      const marker: IMarker | undefined = buffer.type === Resources.normalBufferType ? this.terminal.registerMarker(TerminalMirror.firstRowOf(buffer)) : undefined;
      if (Object.isUndefined(marker))
        return;
      this.commandRows.set(offset, marker);
      marker.onDispose(() => this.commandRows.delete(offset));
      for (const oldest of [...this.commandRows.values()].slice(0, -ProtocolResources.maximumCommandRows))
        oldest.dispose();
    });
  }

  /** Runs before {@link endInput}, which forgets where the line started. */
  public startCommand(id: number, text: string | null = null, startedAt: number | null = null, isHidden: boolean = false): void {
    this.terminal.write(String.empty, () => {
      this.keeper?.startCommand(isHidden || this.hasSpaceBefore());
      const buffer: IBuffer = this.terminal.buffer.active;
      const start: IMarker | undefined = this.inputStart;
      if (buffer.type === Resources.normalBufferType)
        this.commands.start(id, Object.isUndefined(start) || start.isDisposed ? buffer.baseY + buffer.cursorY + TerminalMirror.firstRowOf(buffer) : start.line,
          text ?? (isHidden ? null : this.readInput()), startedAt, isHidden || this.hasSpaceBefore(), this.typedPlace);
    });
  }

  public endCommand(exitCode: number | null, endedAt: number | null = null): void {
    this.terminal.write(String.empty, () => {
      this.commands.end(exitCode, endedAt);
      this.keeper?.endCommand();
    });
  }

  /** The commands that start among `count` stored lines from `start`, with rows counted from there. */
  public placesOfStored(start: number, count: number): readonly TerminalCommandPlace[] {
    const first: number = this.removedLines - this.history.stored.end + start;
    return this.commands.between(first, first + count, t => t - first);
  }

  /** The commands whose lines are still kept, oldest first. */
  public listCommandsAsync(): Promise<readonly ListedCommand[]> {
    return new Promise<readonly ListedCommand[]>(resolve => this.terminal.write(String.empty, () => {
      const shift: number = this.removedLines - this.history.stored.end;
      resolve(this.isDisposed ? [] : this.commands.list(this.history.stored.start + shift, t => t - shift));
    }));
  }

  public findCommandAsync(commandId: number | null, line: number, isUp: boolean): Promise<{ commandId: number; line: number } | null> {
    return new Promise<{ commandId: number; line: number } | null>(resolve => this.terminal.write(String.empty, () => {
      const shift: number = this.removedLines - this.history.stored.end;
      const found: MirrorCommand | null = this.commands.next(commandId, line + shift, isUp);
      resolve(Object.isNull(found) ? null : { commandId: found.id, line: found.line.number - shift });
    }));
  }

  /** Reads lines of a command's output, `start` counted from its first one; null for a command that isn't known any more. */
  public readOutputAsync(id: number, start: number, limit: number): Promise<MirrorOutput | null> {
    return new Promise<MirrorOutput | null>(resolve => this.terminal.write(String.empty, () => {
      const command: MirrorCommand | null = this.isDisposed ? null : this.commands.find(id);
      if (Object.isNull(command)) {
        resolve(null);
        return;
      }
      const buffer: IBuffer = this.terminal.buffer.normal;
      const end: number = command.end?.number ?? this.removedLines + buffer.baseY + buffer.cursorY + (buffer.cursorX > 0 ? 1 : 0);
      const first: number = command.output.number + start;
      const last: number = Math.min(end, first + limit, first < this.removedLines ? this.removedLines : end);
      const count: number = Math.max(0, last - first);
      if (count > 0 && first < this.removedLines) {
        resolve(new MirrorOutput([], first - this.removedLines + this.history.stored.end, count, last === end, command.endLength));
        return;
      }
      const lines: TerminalLine[] = [];
      for (let number: number = first; number < last; number++) {
        const line: IBufferLine | undefined = buffer.getLine(number - this.removedLines);
        if (!Object.isUndefined(line))
          lines.push(this.reader.read(line, BufferRows.lineAt(buffer, number + 1 - this.removedLines)?.isWrapped === true));
      }
      resolve(new MirrorOutput(lines, null, count, last >= end, command.endLength));
    }));
  }

  public startInput(): void {
    this.terminal.write(String.empty, () => {
      this.inputStart?.dispose();
      const buffer: IBuffer = this.terminal.buffer.active;
      this.inputStart = buffer.type === Resources.normalBufferType ? this.terminal.registerMarker(0) : undefined;
      this.inputColumn = buffer.cursorX;
      this.rightPrompt = null;
      this.continuations = [];
    });
  }

  /** The shell drew the prompt of another line of the same command. */
  public continueInput(): void {
    this.terminal.write(String.empty, () => {
      const start: IMarker | undefined = this.inputStart;
      const buffer: IBuffer = this.terminal.buffer.active;
      if (Object.isUndefined(start) || start.isDisposed || buffer.type !== Resources.normalBufferType)
        return;
      let line: number = 0;
      for (let row: number = start.line + 1; row <= buffer.baseY + buffer.cursorY; row++)
        line += buffer.getLine(row)?.isWrapped === true ? 0 : 1;
      if (line > (this.continuations.at(-1)?.line ?? 0) && buffer.cursorX <= ProtocolResources.maximumColumns)
        this.continuations.push(new TerminalInputPart(line, buffer.cursorX));
    });
  }

  public markRightPrompt(): void {
    this.terminal.write(String.empty, () => {
      const start: IMarker | undefined = this.inputStart;
      const buffer: IBuffer = this.terminal.buffer.active;
      if (!Object.isUndefined(start) && !start.isDisposed && buffer.baseY + buffer.cursorY === start.line)
        this.rightPrompt = buffer.cursorX;
    });
  }

  public endInput(): Promise<string | null> {
    return new Promise<string | null>(resolve => this.terminal.write(String.empty, () => {
      const line: string | null = this.isDisposed ? null : this.readInput();
      this.inputStart?.dispose();
      this.inputStart = undefined;
      resolve(line);
    }));
  }

  public findInputAsync(prompt: string): Promise<TerminalInputStart | null> {
    const offset: number = this.writtenOffset;
    return new Promise<TerminalInputStart | null>(resolve => this.terminal.write(String.empty, () => {
      if (this.isDisposed)
        resolve(null);
      else
        resolve(this.writtenOffset === offset ? this.startInputAfter(prompt) : this.findInputAsync(prompt));
    }));
  }

  public readCursorLineAsync(): Promise<CursorLine | null> {
    return new Promise<CursorLine | null>(resolve => this.terminal.write(String.empty, () => resolve(this.isDisposed ? null : this.readCursorLine())));
  }

  /** The last lines up to the cursor, at most `count`, each over all its rows; null on the alternate screen or once disposed. */
  public readLinesToCursorAsync(count: number): Promise<readonly string[] | null> {
    return new Promise<readonly string[] | null>(resolve => this.terminal.write(String.empty, () => resolve(this.isDisposed ? null : this.readLinesToCursor(count))));
  }

  public enterInputAsync(): Promise<string | null> {
    return new Promise<string | null>(resolve => this.terminal.write(String.empty, () => {
      const start: IMarker | undefined = this.inputStart;
      if (this.isDisposed || Object.isUndefined(start) || !this.isCursorOnInput(start)) {
        resolve(null);
        return;
      }
      const typed: string | null = this.readInput();
      const leaving: IDisposable = this.terminal.onWriteParsed(() => {
        if (this.isCursorOnInput(start))
          return;
        leaving.dispose();
        const entered: string | null = this.readInput();
        resolve(Object.isNull(entered) || entered.startsWith(typed ?? String.empty) ? entered ?? typed : null);
      });
    }));
  }

  public isBracketedPasteAsync(): Promise<boolean> {
    return new Promise<boolean>(resolve => this.terminal.write(String.empty, () => resolve(this.terminal.modes.bracketedPasteMode)));
  }

  public anchorAsync(at: MirrorLine | null): Promise<MirrorLine> {
    return new Promise<MirrorLine>(resolve => this.terminal.write(String.empty, () => {
      const buffer: IBuffer = this.terminal.buffer.normal;
      const cursor: number = buffer.baseY + buffer.cursorY;
      const index: number | null = Object.isNull(at) ? cursor : at.index;
      const marker: IMarker | undefined = Object.isNull(index) || this.terminal.buffer.active.type !== Resources.normalBufferType
        ? undefined
        : this.terminal.registerMarker(index - cursor);
      const line: MirrorLine = new MirrorLine(at?.number ?? this.removedLines + cursor, marker);
      if (!Object.isUndefined(marker)) {
        this.anchors.set(line, marker);
        marker.onDispose(() => this.anchors.delete(line));
      }
      resolve(line);
    }));
  }

  public readLinesAsync(start: MirrorLine, end: MirrorLine | null, maximum: number): Promise<TerminalRunOutput> {
    return new Promise<TerminalRunOutput>(resolve => this.terminal.write(String.empty, () => resolve(this.readLines(start.number, end?.number ?? null, maximum))));
  }

  public dispose(): void {
    this.isDisposed = true;
    this.releaseOldest();
    this.terminal.dispose();
  }

  private startInputAfter(prompt: string): TerminalInputStart | null {
    const buffer: IBuffer = this.terminal.buffer.active;
    if (buffer.type !== Resources.normalBufferType)
      return null;
    const cursor: number = buffer.baseY + buffer.cursorY;
    let first: number = cursor;
    while (buffer.getLine(first)?.isWrapped === true)
      first--;
    let text: string = String.empty;
    for (let row: number = first; row <= cursor; row++)
      for (let column: number = 0; column < (row === cursor ? buffer.cursorX : this.terminal.cols); column++) {
        const cell: IBufferCell | undefined = buffer.getLine(row)?.getCell(column);
        if (Object.isUndefined(cell) || cell.getWidth() === 0)
          continue;
        const characters: string = cell.getChars();
        text += characters.length > 0 ? characters : Resources.blankCell;
        if (!prompt.startsWith(text))
          return null;
        if (text.length === prompt.length)
          return this.startInputAt(row, column + cell.getWidth());
      }
    return null;
  }

  private readCursorLine(): CursorLine {
    const buffer: IBuffer = this.terminal.buffer.active;
    if (buffer.type !== Resources.normalBufferType)
      return new CursorLine(String.empty, String.empty, this.currentTitle);
    const cursor: number = buffer.baseY + buffer.cursorY;
    let first: number = cursor;
    while (first > 0 && buffer.getLine(first)?.isWrapped === true)
      first--;
    let before: string = String.empty;
    let text: string = String.empty;
    let row: number = first;
    let line: IBufferLine | undefined = buffer.getLine(row);
    while (!Object.isUndefined(line) && (row <= cursor || line.isWrapped)) {
      if (row <= cursor)
        before += line.translateToString(false, 0, row === cursor ? buffer.cursorX : undefined);
      text += line.translateToString(false);
      line = BufferRows.lineAt(buffer, ++row);
    }
    return new CursorLine(text, before, this.currentTitle);
  }

  private startInputAt(row: number, column: number): TerminalInputStart {
    const buffer: IBuffer = this.terminal.buffer.active;
    const rowsAbove: number = buffer.baseY + buffer.cursorY - row;
    this.inputStart?.dispose();
    this.inputStart = this.terminal.registerMarker(-rowsAbove);
    this.inputColumn = column;
    this.rightPrompt = null;
    this.continuations = [];
    return new TerminalInputStart(rowsAbove, column);
  }

  private get typedPlace(): TypedPlace {
    const start: IMarker | undefined = this.inputStart;
    return Object.isUndefined(start) || start.isDisposed
      ? { parts: [], rightPrompt: null }
      : { parts: [new TerminalInputPart(0, this.inputColumn), ...this.continuations], rightPrompt: this.rightPrompt };
  }

  /** Finds the text of a command from before places were kept: the end of its line that is the same as the text. */
  private findTyped(row: number, text: string | null): TypedPlace {
    const buffer: IBuffer = this.terminal.buffer.normal;
    let rest: string = String.empty;
    for (let next: number = row + 1; BufferRows.lineAt(buffer, next)?.isWrapped === true; next++)
      rest += BufferRows.lineAt(buffer, next)?.translateToString(false) ?? String.empty;
    for (let column: number = 0; !Object.isNull(text) && column < this.terminal.cols; column++)
      if (((buffer.getLine(row)?.translateToString(false, column) ?? String.empty) + rest).trimEnd() === text)
        return { parts: [new TerminalInputPart(0, column)], rightPrompt: null };
    return { parts: [], rightPrompt: null };
  }

  private isCursorOnInput(start: IMarker): boolean {
    const buffer: IBuffer = this.terminal.buffer.normal;
    const cursor: number = buffer.baseY + buffer.cursorY;
    if (start.isDisposed || cursor < start.line)
      return false;
    for (let row: number = start.line + 1; row <= cursor; row++)
      if (buffer.getLine(row)?.isWrapped !== true)
        return false;
    return true;
  }

  private readLinesToCursor(count: number): readonly string[] | null {
    const buffer: IBuffer = this.terminal.buffer.active;
    if (buffer.type !== Resources.normalBufferType)
      return null;
    const cursor: number = buffer.baseY + buffer.cursorY;
    const lines: string[] = [];
    let text: string = String.empty;
    for (let row: number = cursor; row >= 0 && lines.length < count; row--) {
      const line: IBufferLine | undefined = buffer.getLine(row);
      const isWhole: boolean = row < cursor && text.length === 0;
      text = this.readSeen(line, row === cursor ? buffer.cursorX : this.terminal.cols, isWhole) + text;
      if (line?.isWrapped === true || this.isFull(buffer, row - 1) && [...this.wrapped].some(([t, above]) => t.line === row && above === buffer.getLine(row - 1)?.translateToString()))
        continue;
      lines.unshift(text);
      text = String.empty;
    }
    return lines;
  }

  /** The signs of a row that a person sees: one that is concealed, or drawn in the color of its own ground, counts as another sign. */
  private readSeen(line: IBufferLine | undefined, end: number, isWhole: boolean): string {
    let text: string = String.empty;
    let blanks: string = String.empty;
    for (let column: number = 0; column < end; column++) {
      const cell: IBufferCell | undefined = line?.getCell(column);
      if (Object.isUndefined(cell) || cell.getWidth() === 0)
        continue;
      const characters: string = cell.getChars();
      if (characters.length === 0) {
        blanks += Resources.blankCell;
        continue;
      }
      const isUnseen: boolean = cell.isInvisible() !== 0 || !cell.isFgDefault() && !cell.isBgDefault() && cell.isFgRGB() === cell.isBgRGB() && cell.getFgColor() === cell.getBgColor();
      text += blanks + (isUnseen && characters !== Resources.blankCell ? Resources.unseenSign : characters);
      blanks = String.empty;
    }
    return isWhole ? text : text + blanks;
  }

  private keepWrap(params: readonly (number | number[])[], isBelowToo: boolean): boolean {
    const buffer: IBuffer = this.terminal.buffer.active;
    // What went on from an erased row is gone with it.
    this.forgetWraps((t, row) => isBelowToo ? t > row : t === row + 1);
    if (params[0] !== 0 || buffer.type !== Resources.normalBufferType || buffer.cursorX !== 0 || buffer.getLine(buffer.baseY + buffer.cursorY)?.isWrapped !== true)
      return false;
    const marker: IMarker | undefined = this.terminal.registerMarker(0);
    if (!Object.isUndefined(marker)) {
      this.wrapped.set(marker, buffer.getLine(marker.line - 1)?.translateToString() ?? String.empty);
      marker.onDispose(() => this.wrapped.delete(marker));
    }
    if (this.wrapped.size > Resources.wrappedRows)
      [...this.wrapped.keys()][0]?.dispose();
    return false;
  }

  /** Forgets the remembered rows that the test picks, which gets a row's place and the cursor's. */
  private forgetWraps(isPicked: (row: number, cursor: number) => boolean): void {
    const buffer: IBuffer = this.terminal.buffer.active;
    if (buffer.type !== Resources.normalBufferType)
      return;
    for (const marker of [...this.wrapped.keys()])
      if (isPicked(marker.line, buffer.baseY + buffer.cursorY))
        marker.dispose();
  }

  /** Whether a row is drawn up to its last column. */
  private isFull(buffer: IBuffer, row: number): boolean {
    const cell: IBufferCell | undefined = row < 0 ? undefined : buffer.getLine(row)?.getCell(this.terminal.cols - 1);
    return !Object.isUndefined(cell) && (cell.getWidth() === 0 || cell.getChars().length > 0);
  }

  private readInput(): string | null {
    const start: IMarker | undefined = this.inputStart;
    if (Object.isUndefined(start) || start.isDisposed)
      return null;
    const buffer: IBuffer = this.terminal.buffer.normal;
    let text: string = String.empty;
    let line: IBufferLine | undefined = buffer.getLine(start.line);
    for (let index: number = start.line; !Object.isUndefined(line); index++) {
      const next: IBufferLine | undefined = BufferRows.lineAt(buffer, index + 1);
      const continues: boolean = next?.isWrapped === true;
      const end: number | undefined = index === start.line && !continues ? this.findRightPrompt(line) : undefined;
      text += line.translateToString(!continues, index === start.line ? this.inputColumn : 0, end);
      line = continues ? next : undefined;
    }
    if (Resources.terminalMirrorLeadingWhiteSpace.test(text))
      return null;
    const command: string = text.trim().slice(0, ProtocolResources.maximumSuggestionLength).trim();
    return command.length === 0 ? null : command;
  }

  private hasSpaceBefore(): boolean {
    const start: IMarker | undefined = this.inputStart;
    const typed: string | undefined = Object.isUndefined(start) || start.isDisposed ? undefined
      : this.terminal.buffer.normal.getLine(start.line)?.translateToString(true, this.inputColumn);
    return !Object.isUndefined(typed) && Resources.terminalMirrorLeadingWhiteSpace.test(typed);
  }

  private findRightPrompt(line: IBufferLine): number | undefined {
    const column: number | null = this.rightPrompt;
    return !Object.isNull(column) && column > this.inputColumn && line.translateToString(false, column - 1, column).trim().length === 0 ? column : undefined;
  }

  private readInputStart(): TerminalInputStart | null {
    const buffer: IBuffer = this.terminal.buffer.active;
    const start: IMarker | undefined = this.inputStart;
    const cursor: number = buffer.baseY + buffer.cursorY;
    if (Object.isUndefined(start) || start.isDisposed || buffer.type !== Resources.normalBufferType || start.line > cursor)
      return null;
    return new TerminalInputStart(cursor - start.line, this.inputColumn, this.rightPrompt);
  }

  private readCommandRows(): readonly MirrorCommandRow[] {
    const buffer: IBuffer = this.terminal.buffer.active;
    const cursor: number = buffer.baseY + buffer.cursorY;
    if (buffer.type !== Resources.normalBufferType)
      return [];
    return [...this.commandRows].filter(([, marker]) => marker.line <= cursor).map(([offset, marker]) => new MirrorCommandRow(offset, cursor - marker.line));
  }

  private readPlaces(): readonly TerminalCommandPlace[] {
    const buffer: IBuffer = this.terminal.buffer.active;
    if (buffer.type !== Resources.normalBufferType)
      return [];
    const cursor: number = this.removedLines + buffer.baseY + buffer.cursorY;
    return this.commands.between(this.removedLines, cursor + 1, t => cursor - t);
  }

  private readLines(start: number, end: number | null, maximum: number): TerminalRunOutput {
    const buffer: IBuffer = this.terminal.buffer.normal;
    const last: number = Math.min(end ?? this.removedLines + buffer.baseY + buffer.cursorY + 1, this.removedLines + buffer.length);
    let first: number = Math.max(start, last - maximum, this.removedLines);
    while (first < last && buffer.getLine(first - this.removedLines)?.isWrapped === true)
      first++;
    const lines: TerminalLine[] = [];
    let line: IBufferLine | undefined = buffer.getLine(first - this.removedLines);
    for (let number: number = first; number < last && !Object.isUndefined(line); number++) {
      const next: IBufferLine | undefined = BufferRows.lineAt(buffer, number + 1 - this.removedLines);
      lines.push(this.reader.read(line, next?.isWrapped === true));
      line = next;
    }
    return new TerminalRunOutput(lines, Math.max(0, Math.min(first, last) - start));
  }

  private resizeNow(size: TerminalSize): void {
    if (this.isDisposed)
      return;

    this.releaseOldest();
    this.keeper?.flush();
    const buffer: IBuffer = this.terminal.buffer.normal;
    this.terminal.options.scrollback = Math.max(Resources.scrollback, buffer.length * Math.ceil(this.terminal.cols / size.columns));
    this.terminal.resize(size.columns, size.rows);
    this.commands.renumber();
    this.keeper?.renumber();
    const excess: number = buffer.baseY - Resources.scrollback;
    let line: IBufferLine | undefined = buffer.getLine(0);
    for (let y: number = 0; y < excess && !Object.isUndefined(line); y++) {
      const next: IBufferLine | undefined = buffer.getLine(y + 1);
      this.store(this.reader.read(line, next?.isWrapped === true));
      line = next;
    }
    this.terminal.options.scrollback = Resources.scrollback;
    this.capture();
    for (const [anchor, marker] of this.anchors)
      anchor.renumber(this.removedLines + marker.line);
  }

  private capture(): void {
    if (this.oldestMarker?.isDisposed === true && !Object.isNull(this.oldest))
      this.store(this.oldest);
    this.releaseOldest();
    const buffer: IBuffer = this.terminal.buffer.normal;
    if (buffer.baseY === Resources.scrollback) {
      this.oldestMarker = this.terminal.registerMarker(-buffer.baseY - buffer.cursorY) ?? null;
      const line: IBufferLine | undefined = buffer.getLine(0);
      if (!Object.isNull(this.oldestMarker) && !Object.isUndefined(line))
        this.oldest = this.reader.read(line, buffer.getLine(1)?.isWrapped === true);
    }
  }

  private releaseOldest(): void {
    this.oldestMarker?.dispose();
    this.oldestMarker = null;
    this.oldest = null;
  }

  private store(line: TerminalLine): void {
    const json: string = this.history.append(line);
    this.keeper?.store(this.removedLines, json);
    this.removedLines++;
  }

  private eraseSaved(params: readonly (number | number[])[]): boolean {
    if (params[0] === Resources.eraseSavedLinesParameter && this.terminal.buffer.active.type === Resources.normalBufferType) {
      this.removedLines += this.terminal.buffer.normal.baseY;
      this.commands.forgetBefore(this.removedLines);
      this.forgetStored();
    }
    return false;
  }

  private reset(): boolean {
    this.removedLines += this.terminal.buffer.normal.length;
    this.commands.forgetBefore(this.removedLines);
    for (const marker of [...this.commandRows.values()])
      marker.dispose();
    return this.forgetStored();
  }

  private forgetStored(): boolean {
    // They hold text of the rows above them.
    for (const marker of [...this.wrapped.keys()])
      marker.dispose();
    this.releaseOldest();
    this.history.clear();
    this.keeper?.clear();
    return false;
  }

  private changeTitle(title: string): void {
    this.currentTitle = title.slice(0, ProtocolResources.maximumTitleLength);
    this.listener.onTitleChanged(this.currentTitle);
  }

  private static firstRowOf(buffer: IBuffer): number {
    let row: number = buffer.baseY + buffer.cursorY;
    let offset: number = 0;
    if (buffer.cursorX === 0 && row > 0) {
      row--;
      offset--;
    }
    for (let line: IBufferLine | undefined = buffer.getLine(row); row > 0 && line?.isWrapped === true; line = buffer.getLine(row)) {
      row--;
      offset--;
    }
    return offset;
  }
}
