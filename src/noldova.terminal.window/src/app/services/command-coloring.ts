/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources, TerminalShellKind } from "@noldova/terminal.protocol";
import type { IBuffer, IBufferCell, IBufferLine, IDisposable, IMarker, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import { CommandTokenKind } from "../enums/command-token-kind.ts";
import { CommandColorRun } from "../models/command-color-run.ts";
import { CommandColorSpan } from "../models/command-color-span.ts";
import { CommandColors } from "../models/command-colors.ts";
import { TypedCommand } from "../models/typed-command.ts";
import { TypedPart } from "../models/typed-part.ts";
import { BufferRows } from "./buffer-rows.ts";
import { CommandLineTokens } from "./command-line-tokens.ts";
import { CommandPromptTokens } from "./command-prompt-tokens.ts";
import { DecoratedRows } from "./decorated-rows.ts";

/** Colors the commands typed at the prompts. It knows them all, also while it is off, so that turning it on colors what is on the screen already. */
export class CommandColoring {
  private static readonly maximum: number = 1_000;

  private readonly terminal: Terminal;
  private readonly log: (message: string) => void;
  private readonly subscriptions: readonly IDisposable[];
  private isEnabled: boolean = false;
  private isDrawnByShell: boolean = false;
  private isPowerShell: boolean = false;
  private isZsh: boolean = false;
  private isCommandPrompt: boolean = false;
  private colors: CommandColors = new CommandColors();
  /** The line at the prompt. */
  private input: TypedCommand | null = null;
  /** The lines entered before it, oldest first. */
  private entered: TypedCommand[] = [];
  /** Whether the entered ones wait to be read again, which a full-screen program holds up. */
  private isStale: boolean = false;
  private find: ((names: readonly string[]) => Promise<readonly string[]>) | null = null;
  private given: ((names: readonly string[]) => Promise<readonly string[]>) | null = null;
  private isAsking: boolean = false;
  private finders: number = 0;
  private resumes: number = 0;

  public constructor(terminal: Terminal, log: (message: string) => void) {
    this.terminal = terminal;
    this.log = log;
    this.subscriptions = [
      terminal.onWriteParsed(() => this.update()),
      terminal.onResize(() => this.colorEntered()),
      // A program that resets the terminal leaves no row of before.
      terminal.parser.registerEscHandler({ final: Resources.resetSequenceEnd }, () => {
        this.clear();
        return false;
      })
    ];
  }

  public enable(isEnabled: boolean): void {
    if (this.isEnabled === isEnabled)
      return;
    this.isEnabled = isEnabled;
    this.colorEntered();
  }

  public setShell(kind: TerminalShellKind): void {
    this.isPowerShell = kind === TerminalShellKind.PowerShell;
    this.isZsh = kind === TerminalShellKind.Zsh;
    this.isCommandPrompt = kind === TerminalShellKind.CommandPrompt;
    this.isDrawnByShell = kind === TerminalShellKind.Fish;
    this.colorEntered();
  }

  public setFinder(find: (names: readonly string[]) => Promise<readonly string[]>): void {
    this.find = find;
    this.given = find;
    this.finders++;
    this.isAsking = false;
    this.input?.missing.clear();
    this.update();
  }

  public resumeFinder(): void {
    this.resumes++;
    if (!Object.isNull(this.find) || Object.isNull(this.given))
      return;
    this.find = this.given;
    this.update();
  }

  public setColors(colors: CommandColors): void {
    this.colors = colors;
    for (const run of this.runs)
      this.paint(run);
  }

  public startInput(): void {
    this.startInputAt(0, this.terminal.buffer.active.cursorX);
  }

  public startInputAt(rowsAbove: number, column: number, rightPrompt: number | null = null): void {
    this.endInput();
    const marker: IMarker | undefined = this.isNormal ? this.terminal.registerMarker(-rowsAbove) : undefined;
    if (!Object.isUndefined(marker)) {
      // A prompt drawn again on the same row takes the place of the one before.
      this.drop(t => t.marker.line >= marker.line);
      this.input = new TypedCommand(marker, [new TypedPart(0, column)], rightPrompt, this.terminal.cols);
    }
    this.update();
  }

  public markRightPrompt(): void {
    const input: TypedCommand | null = this.input;
    const buffer: IBuffer = this.terminal.buffer.active;
    if (Object.isNull(input) || input.marker.isDisposed || buffer.baseY + buffer.cursorY !== input.marker.line)
      return;
    input.rightPrompt = buffer.cursorX;
    this.update();
  }

  public continueInput(): void {
    const input: TypedCommand | null = this.input;
    const buffer: IBuffer = this.terminal.buffer.active;
    if (Object.isNull(input) || input.marker.isDisposed || !this.isNormal)
      return;
    let line: number = 0;
    for (let row: number = input.marker.line + 1; row <= buffer.baseY + buffer.cursorY; row++)
      line += buffer.getLine(row)?.isWrapped === true ? 0 : 1;
    if (input.parts.some(t => t.line >= line))
      return;
    input.parts.push(new TypedPart(line, buffer.cursorX));
    this.update();
  }

  public endInput(): void {
    const input: TypedCommand | null = this.input;
    this.input = null;
    if (!Object.isNull(input))
      this.enter(input);
  }

  /** Adds a command from before the pane was drawn, whose text starts `rowsAbove` rows above the cursor or is written there next. Without its first line it gets no colors. */
  public add(parts: readonly TypedPart[], rightPrompt: number | null, rowsAbove: number, firstLine: string | null): void {
    const marker: IMarker | undefined = this.isNormal && parts.length > 0 ? this.terminal.registerMarker(-rowsAbove) : undefined;
    if (!Object.isUndefined(marker))
      this.entered.push(new TypedCommand(marker, parts, rightPrompt, this.terminal.cols, firstLine));
  }

  /** Reads and colors the entered commands anew, such as the added ones once their text is there. */
  public colorEntered(): void {
    this.isStale = true;
    this.update();
  }

  /** Forgets every command, such as once the terminal is reset, whose rows are all new. */
  public clear(): void {
    this.input?.dispose();
    this.input = null;
    this.drop(() => true);
  }

  public dispose(): void {
    for (const subscription of this.subscriptions)
      subscription.dispose();
    this.clear();
  }

  private get isNormal(): boolean {
    return this.terminal.buffer.active.type !== Resources.alternateBuffer;
  }

  private get runs(): readonly CommandColorRun[] {
    return [...this.entered, ...Object.isNull(this.input) ? [] : [this.input]].flatMap(t => t.runs);
  }

  private update(): void {
    this.dropErased();
    if (this.isStale && this.isNormal) {
      this.isStale = false;
      this.drop(t => t.marker.isDisposed);
      for (const command of this.entered) {
        let text: string = this.readText(command);
        if (Object.isNull(command.text) && !command.isWrittenAs(text)) {
          // Text that needed the right prompt's place took it away.
          command.rightPrompt = null;
          text = this.readText(command);
        }
        if (Object.isNull(command.text) && command.isWrittenAs(text))
          command.text = text;
        this.color(command, command.text === text);
      }
    }
    if (!Object.isNull(this.input)) {
      this.dropRightPrompt(this.input);
      this.color(this.input, true);
    }
  }

  /** A shell takes its right prompt away once the text needs its place, as text that wraps does. In another width the prompt wraps by itself. */
  private dropRightPrompt(input: TypedCommand): void {
    if (this.isNormal && !input.marker.isDisposed && input.columns === this.terminal.cols &&
      BufferRows.lineAt(this.terminal.buffer.active, input.marker.line + 1)?.isWrapped === true)
      input.rightPrompt = null;
  }

  private enter(command: TypedCommand): void {
    command.text = this.isNormal ? this.readText(command) : null;
    if (command.marker.isDisposed || Object.isNull(command.text) || command.text.trim() === String.empty) {
      command.dispose();
      return;
    }
    this.entered.push(command);
    if (this.entered.length > CommandColoring.maximum)
      this.drop((_, index) => index < this.entered.length - CommandColoring.maximum);
  }

  private color(command: TypedCommand, isKnown: boolean): void {
    const found: readonly CommandColorSpan[] = isKnown ? this.read(command) : [];
    let kept: number = 0;
    while (kept < found.length && found[kept]?.isDrawnBy(command.runs[kept]) === true)
      kept++;
    if (kept === found.length && kept === command.runs.length)
      return;
    const buffer: IBuffer = this.terminal.buffer.active;
    const cursorRow: number = buffer.baseY + buffer.cursorY;
    DecoratedRows.change(this.terminal, () => {
      const gone: readonly number[] = command.runs.slice(kept).map(t => t.marker.line);
      command.clearColors(kept);
      const added: readonly CommandColorRun[] = found.slice(kept).map(t =>
        new CommandColorRun(this.terminal.registerMarker(t.row - cursorRow), t.x, t.width, t.kind, t.text));
      command.runs = [...command.runs, ...added];
      for (const run of added)
        this.paint(run);
      return [...gone, ...added.map(t => t.marker.line)];
    });
  }

  private read(command: TypedCommand): CommandColorSpan[] {
    if (!this.isEnabled || this.isDrawnByShell || command.marker.isDisposed || !this.isNormal)
      return [];
    const text: string = this.readText(command);
    const kinds: (CommandTokenKind | undefined)[] = new Array<CommandTokenKind | undefined>(text.length);
    const unasked: Set<string> = new Set<string>();
    for (const token of this.isCommandPrompt ? CommandPromptTokens.read(text) : CommandLineTokens.read(text, this.isPowerShell, this.isZsh)) {
      const name: string = text.slice(token.start, token.end);
      const isAsked: boolean = token.kind === CommandTokenKind.Command && Resources.askedCommandPattern.test(name);
      if (isAsked && !command.missing.has(name))
        unasked.add(name);
      kinds.fill(isAsked && command.missing.get(name) === true ? CommandTokenKind.NotFound : token.kind, token.start, token.end);
    }
    // What the shell would find now says nothing about a command from before.
    if (command === this.input)
      this.ask([...unasked], command.missing);
    const found: CommandColorSpan[] = [];
    let unit: number = 0;
    let open: CommandColorSpan | null = null;
    this.walk(command, (row, x, width, isPlain, characters) => {
      const kind: CommandTokenKind | undefined = isPlain ? kinds[unit] : undefined;
      unit += characters.length;
      if (open?.continuesAt(row, x, kind) === true)
        open.extend(width, characters);
      else {
        if (!Object.isNull(open))
          found.push(open);
        open = Object.isUndefined(kind) ? null : new CommandColorSpan(row, x, width, kind, characters);
      }
    });
    if (!Object.isNull(open))
      found.push(open);
    return found;
  }

  private readText(command: TypedCommand): string {
    let text: string = String.empty;
    this.walk(command, (_row, _x, _width, _isPlain, characters) => {
      text += characters;
    });
    return text;
  }

  private walk(command: TypedCommand, visit: (row: number, x: number, width: number, isPlain: boolean, characters: string) => void): void {
    if (command.marker.isDisposed)
      return;
    const buffer: IBuffer = this.terminal.buffer.active;
    let start: number = command.marker.line;
    let at: number = 0;
    for (const [index, { line, column }] of command.parts.entries()) {
      for (; at < line; at++)
        do
          start++;
        while (BufferRows.lineAt(buffer, start)?.isWrapped === true);
      if (index > 0)
        visit(start, column, 0, false, Resources.commandLineBreak);
      const end: number = this.findTextEnd(buffer, start, column, index === 0 ? command.rightPrompt : null);
      let place: number = 0;
      for (const [offset, length] of this.rowLengths(buffer, start).entries()) {
        for (let x: number = Math.max(0, column - place); x < length && place + x < end; x++) {
          const cell: IBufferCell | undefined = buffer.getLine(start + offset)?.getCell(x);
          if (!Object.isUndefined(cell) && cell.getWidth() > 0) {
            const characters: string = cell.getChars();
            visit(start + offset, x, cell.getWidth(), cell.isFgDefault(), characters.length > 0 ? characters : Resources.emptyCellText);
          }
        }
        place += length;
      }
    }
  }

  /** How many cells each row of a line holds, without the one left empty where a wide character moved to the next row. */
  private rowLengths(buffer: IBuffer, start: number): readonly number[] {
    const lengths: number[] = [];
    let cells: IBufferLine | undefined = BufferRows.lineAt(buffer, start);
    while (!Object.isUndefined(cells)) {
      const below: IBufferLine | undefined = BufferRows.lineAt(buffer, start + lengths.length + 1);
      const next: IBufferLine | undefined = below?.isWrapped === true ? below : undefined;
      const length: number = Math.min(cells.length, this.terminal.cols);
      const last: IBufferCell | undefined = cells.getCell(length - 1);
      const isMoved: boolean = next?.getCell(0)?.getWidth() === Resources.wideCharacterCells && last?.getWidth() === 1 && last.getChars() === String.empty;
      lengths.push(isMoved ? length - 1 : length);
      cells = next;
    }
    return lengths;
  }

  /** Where a line's text ends, counted from its first cell: after the last cell that isn't blank, and before the right prompt. */
  private findTextEnd(buffer: IBuffer, start: number, first: number, limit: number | null): number {
    const lengths: readonly number[] = this.rowLengths(buffer, start);
    let place: number = lengths.reduce((sum, t) => sum + t, 0);
    for (const [offset, length] of [...lengths.entries()].reverse()) {
      place -= length;
      const cells: IBufferLine | undefined = buffer.getLine(start + offset);
      for (let x: number = Math.min(length, (limit ?? Infinity) - place) - 1; x >= 0 && place + x >= first; x--) {
        const cell: IBufferCell | undefined = cells?.getCell(x);
        if (!Object.isUndefined(cell) && cell.getChars().trim() !== String.empty)
          return place + x + cell.getWidth();
      }
    }
    return first;
  }

  private ask(names: readonly string[], missing: Map<string, boolean>): void {
    const find: ((names: readonly string[]) => Promise<readonly string[]>) | null = this.find;
    if (Object.isNull(find) || this.isAsking || names.length === 0)
      return;
    const asked: readonly string[] = names.slice(0, ProtocolResources.maximumLookedUpCommands);
    const finder: number = this.finders;
    const resumes: number = this.resumes;
    this.isAsking = true;
    void find(asked)
      .then(found => {
        for (const name of asked)
          missing.set(name, found.includes(name));
      }, (error: unknown) => {
        this.log(Resources.formatCommandLookupFailed(error));
        if (this.finders === finder && this.resumes === resumes)
          this.find = null;
      })
      .finally(() => {
        if (this.finders !== finder)
          return;
        this.isAsking = false;
        this.update();
      });
  }

  private paint(run: CommandColorRun): void {
    run.decoration?.dispose();
    const color: string | undefined = this.colors.colorOf(run.kind);
    run.decoration = Object.isUndefined(color) || run.marker.isDisposed
      ? undefined
      : this.terminal.registerDecoration({ marker: run.marker, x: run.x, width: run.width, foregroundColor: color, layer: Resources.commandColorDecorationLayer });
  }

  private drop(isDropped: (command: TypedCommand, index: number) => boolean): void {
    const dropped: readonly TypedCommand[] = this.entered.filter(isDropped);
    if (dropped.length === 0)
      return;
    this.entered = this.entered.filter(t => !dropped.includes(t));
    for (const command of dropped)
      command.dispose();
  }

  private dropErased(): void {
    const buffer: IBuffer = this.terminal.buffer.active;
    if (!this.isNormal)
      return;
    for (const command of this.entered) {
      const erased: readonly CommandColorRun[] = command.runs.filter(t => !t.marker.isDisposed &&
        t.marker.line >= buffer.baseY &&
        buffer.getLine(t.marker.line)?.translateToString(false, t.x, t.x + t.width) !== t.text);
      if (erased.length === 0)
        continue;
      command.runs = command.runs.filter(t => !erased.includes(t));
      for (const run of erased) {
        run.decoration?.dispose();
        run.marker.dispose();
      }
    }
  }
}
