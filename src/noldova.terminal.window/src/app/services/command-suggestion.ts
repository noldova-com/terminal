/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources, TerminalShellKind } from "@noldova/terminal.protocol";
import type { IBuffer, IBufferLine, IDecoration, IDisposable, IMarker, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";

export class CommandSuggestion {
  private readonly terminal: Terminal;
  private readonly subscriptions: readonly IDisposable[];
  private commands: readonly string[] = [];
  private start: IMarker | null = null;
  private startColumn: number = 0;
  private rightPrompt: IMarker | null = null;
  private rightPromptColumn: number = 0;
  private decoration: IDecoration | null = null;
  private shown: string | null = null;
  private shownAt: string = String.empty;
  private isEnabled: boolean = true;
  /** How often a list of commands was asked for, so that only the last one is taken. */
  private asks: number = 0;
  /** The commands started since the last list was asked for, newest first; null while none is awaited, or once the suggestions were turned off, so that a late list doesn't bring them back. */
  private added: readonly string[] | null = null;
  private isDrawnByShell: boolean = false;
  private isPowerShell: boolean = false;
  private protectedText: RegExp = Resources.posixProtectedText;
  private isHeld: boolean = false;
  private expected: string | null = null;
  /** The line as it was typed when a key other than text came before the screen showed all of it, until the screen does: what is drawn until then answers the text, not that key. */
  private unshown: string | null = null;
  private isQuiet: boolean = false;
  private isLost: boolean = false;
  private quietTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  private lostTimer: ReturnType<typeof setTimeout> | undefined = undefined;

  public constructor(terminal: Terminal) {
    this.terminal = terminal;
    this.subscriptions = [
      terminal.onData(t => this.hold(t)),
      terminal.onWriteParsed(() => this.answer()),
      terminal.onCursorMove(() => this.update()),
      terminal.onResize(() => this.update())
    ];
  }

  public enable(isEnabled: boolean): void {
    this.isEnabled = isEnabled;
    if (!isEnabled) {
      this.commands = [];
      this.added = null;
    }
    this.update();
  }

  public setShell(kind: TerminalShellKind): void {
    this.isDrawnByShell = kind === TerminalShellKind.Fish;
    this.isPowerShell = kind === TerminalShellKind.PowerShell;
    this.protectedText = this.isPowerShell ? Resources.powerShellProtectedText :
      kind === TerminalShellKind.CommandPrompt ? Resources.commandPromptProtectedText : Resources.posixProtectedText;
    this.update();
  }

  public hasWordBreak(word: string): boolean {
    return Resources.completionBlank.test(word.replace(this.protectedText, String.empty));
  }

  public needsNativeTab(word: string): boolean {
    return this.isPowerShell && Resources.supplementaryCharacter.test(word);
  }

  /** Called as a list of commands is asked for. What it returns takes the list over once it has come, or null once none will come, unless the suggestions were off meanwhile or a newer list was asked for. */
  public expectCommands(): (commands: readonly string[] | null) => void {
    const ask: number = ++this.asks;
    this.added = this.isEnabled ? [] : null;
    return commands => {
      if (ask !== this.asks)
        return;
      const added: readonly string[] | null = this.added;
      this.added = null;
      if (!Object.isNull(commands) && !Object.isNull(added))
        this.setCommands(CommandSuggestion.join(added, commands));
    };
  }

  public remember(command: string): void {
    if (!this.isEnabled)
      return;
    if (!Object.isNull(this.added))
      this.added = CommandSuggestion.join([command], this.added);
    this.setCommands(CommandSuggestion.join([command], this.commands));
  }

  public startInput(): void {
    this.startInputAt(0, this.terminal.buffer.active.cursorX);
  }

  public startInputAt(rowsAbove: number, column: number, rightPrompt: number | null = null): void {
    this.start?.dispose();
    this.rightPrompt?.dispose();
    const isNormal: boolean = this.terminal.buffer.active.type !== Resources.alternateBuffer;
    this.start = isNormal ? this.terminal.registerMarker(-rowsAbove) : null;
    this.startColumn = column;
    this.rightPrompt = isNormal && !Object.isNull(rightPrompt) ? this.terminal.registerMarker(-rowsAbove) : null;
    this.rightPromptColumn = rightPrompt ?? 0;
    this.update();
  }

  public markRightPrompt(): void {
    const start: IMarker | null = this.start;
    const buffer: IBuffer = this.terminal.buffer.active;
    if (Object.isNull(start) || start.isDisposed || buffer.baseY + buffer.cursorY !== start.line)
      return;
    this.rightPrompt?.dispose();
    this.rightPrompt = this.terminal.registerMarker(0);
    this.rightPromptColumn = buffer.cursorX;
    this.update();
  }

  public endInput(): void {
    this.start?.dispose();
    this.start = null;
    this.rightPrompt?.dispose();
    this.rightPrompt = null;
    this.update();
  }

  public take(event: KeyboardEvent): string | null {
    const rest: string | null = this.shown;
    if (Object.isNull(rest) ||
      event.isComposing ||
      event.key === Resources.composingKey ||
      event.type !== Resources.keyDownEvent ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !Resources.suggestionKeys.includes(event.key))
      return null;
    this.hold(rest);
    return rest;
  }

  /** Whether a key other than text, such as Backspace, came before the screen showed the text it follows, so the line on the screen isn't the shell's. */
  public get hasEditedUnshown(): boolean {
    return this.isHeld && !Object.isNull(this.unshown);
  }

  public readLine(): string | null {
    return this.isHolding() ? this.expected : this.readTyped();
  }

  public readTyped(): string | null {
    const start: IMarker | null = this.start;
    const buffer: IBuffer = this.terminal.buffer.active;
    if (Object.isNull(start) || start.isDisposed || buffer.type === Resources.alternateBuffer)
      return null;
    return CommandSuggestion.readBetween(buffer, start.line, this.startColumn, buffer.baseY + buffer.cursorY, buffer.cursorX);
  }

  public dispose(): void {
    for (const subscription of this.subscriptions)
      subscription.dispose();
    clearTimeout(this.quietTimer);
    clearTimeout(this.lostTimer);
    this.start?.dispose();
    this.start = null;
    this.rightPrompt?.dispose();
    this.rightPrompt = null;
    this.hide();
  }

  private setCommands(commands: readonly string[]): void {
    this.commands = commands;
    this.update();
  }

  private hold(input: string): void {
    const typed: string | null = this.isHeld ? this.expected : this.readTyped();
    const isText: boolean = Resources.plainInput.test(input);
    if (!this.isHeld)
      this.unshown = null;
    if (!isText && !Object.isNull(typed) && typed !== this.readTyped())
      this.unshown = typed;
    this.expected = !Object.isNull(typed) && isText ? typed + input : null;
    this.isHeld = true;
    this.isQuiet = false;
    this.isLost = false;
    clearTimeout(this.quietTimer);
    clearTimeout(this.lostTimer);
    this.lostTimer = setTimeout(() => {
      this.isLost = true;
      this.update();
    }, Resources.inputLostMilliseconds);
    this.hide();
  }

  private answer(): void {
    if (this.isHeld) {
      this.isQuiet = false;
      clearTimeout(this.quietTimer);
      const typed: string | null = this.readTyped();
      // The line can also skip the earlier text, when the shell answers that and the later key in one write.
      if (Object.isNull(this.unshown) || Object.isNull(typed) || !this.unshown.startsWith(typed)) {
        this.unshown = null;
        this.quietTimer = setTimeout(() => {
          this.isQuiet = true;
          this.update();
        }, Resources.inputQuietMilliseconds);
      }
      else if (typed === this.unshown)
        this.unshown = null;
    }
    this.update();
  }

  private isHolding(): boolean {
    if (!this.isHeld)
      return false;
    const typed: string | null = this.readTyped();
    const expected: string | null = this.expected;
    this.isHeld = typed !== expected && !((this.isQuiet || this.isLost) && (Object.isNull(typed) || expected?.startsWith(typed) !== true));
    return this.isHeld;
  }

  private update(): void {
    const buffer: IBuffer = this.terminal.buffer.active;
    const row: number = buffer.baseY + buffer.cursorY;
    const written: number = CommandSuggestion.findWritten(buffer, row, buffer.cursorX);
    const rest: string | null = this.isEnabled && !this.isDrawnByShell && !this.isHolding() ? this.find(row, written) : null;
    const at: string = Resources.formatShownAt(row, buffer.cursorX, written, this.terminal.cols);
    if (rest === this.shown && at === this.shownAt)
      return;
    this.hide();
    if (!Object.isNull(rest))
      this.show(rest, written - buffer.cursorX, at);
  }

  private find(row: number, written: number): string | null {
    const typed: string | null = this.readTyped();
    if (Object.isNull(typed) ||
      typed.trim().length === 0 ||
      written === -1 ||
      written === this.terminal.buffer.active.cursorX ||
      written < this.findRightPrompt(row))
      return null;
    const command: string | undefined = this.commands.find(t => t.length > typed.length && t.startsWith(typed));
    return Object.isUndefined(command) ? null : command.slice(typed.length);
  }

  private findRightPrompt(row: number): number {
    const marker: IMarker | null = this.rightPrompt;
    return !Object.isNull(marker) && !marker.isDisposed && marker.line === row ? this.rightPromptColumn : this.terminal.cols;
  }

  private show(rest: string, room: number, at: string): void {
    const buffer: IBuffer = this.terminal.buffer.active;
    const characters: string[] = [...rest].slice(0, room);
    const marker: IMarker = this.terminal.registerMarker(0);
    const decoration: IDecoration | undefined = this.terminal.registerDecoration({ marker, x: buffer.cursorX, width: characters.length, layer: Resources.suggestionDecorationLayer });
    if (Object.isUndefined(decoration)) {
      marker.dispose();
      return;
    }
    decoration.onDispose(() => marker.dispose());
    decoration.onRender(t => this.fill(t, characters));
    this.decoration = decoration;
    this.shown = rest;
    this.shownAt = at;
  }

  private fill(element: HTMLElement, characters: readonly string[]): void {
    const { theme, fontFamily = String.empty, fontSize = Resources.defaultFontSize } = this.terminal.options;
    element.classList.add(Resources.suggestionClass);
    element.style.color = theme?.brightBlack ?? String.empty;
    element.style.fontFamily = fontFamily;
    element.style.fontSize = Resources.formatPixels(fontSize);
    element.style.lineHeight = element.style.height;
    const width: string = Resources.formatPixels(element.getBoundingClientRect().width / characters.length);
    element.replaceChildren(...characters.map(t => {
      const cell: HTMLSpanElement = document.createElement(Resources.spanTag);
      cell.textContent = t;
      cell.style.width = width;
      return cell;
    }));
  }

  private hide(): void {
    this.decoration?.dispose();
    this.decoration = null;
    this.shown = null;
    this.shownAt = String.empty;
  }

  private static readBetween(buffer: IBuffer, row: number, column: number, cursorRow: number, cursorColumn: number): string | null {
    if (cursorRow < row || cursorRow === row && cursorColumn < column)
      return null;
    let text: string = String.empty;
    for (let index: number = row; index <= cursorRow; index++) {
      const line: IBufferLine | undefined = buffer.getLine(index);
      if (Object.isUndefined(line) || index > row && !line.isWrapped)
        return null;
      text += line.translateToString(false, index === row ? column : 0, index === cursorRow ? cursorColumn : CommandSuggestion.findEnd(line, buffer.getLine(index + 1)));
    }
    return text;
  }

  /** Where a wrapped row's text ends: a wide character that didn't fit leaves the row's last cell empty. */
  private static findEnd(line: IBufferLine, next: IBufferLine | undefined): number {
    const last: number = line.length - 1;
    return next?.getCell(0)?.getWidth() === 2 && line.getCell(last)?.getChars() === String.empty ? last : line.length;
  }

  private static findWritten(buffer: IBuffer, row: number, column: number): number {
    let written: number = -1;
    for (let index: number = row; ; index++) {
      const line: IBufferLine | undefined = buffer.getLine(index);
      if (Object.isUndefined(line) || index > row && !line.isWrapped)
        return written;
      const text: string = line.translateToString(false, index === row ? column : 0);
      const found: number = text.search(Resources.nonBlankPattern);
      if (index === row)
        written = column + (found === -1 ? text.length : found);
      else if (found !== -1)
        return -1;
    }
  }

  private static join(newer: readonly string[], older: readonly string[]): readonly string[] {
    return [...newer, ...older.filter(t => !newer.includes(t))].slice(0, ProtocolResources.maximumSuggestedCommands);
  }
}
