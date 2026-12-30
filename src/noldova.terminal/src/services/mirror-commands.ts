/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalCommandPlace } from "@noldova/terminal.protocol";
import type { IBuffer, IMarker, Terminal as XtermTerminal } from "@xterm/headless";

import type { KeptMark } from "../models/kept-text.ts";
import type { ListedCommand } from "../models/listed-command.ts";
import { MirrorCommand } from "../models/mirror-command.ts";
import { MirrorLine } from "../models/mirror-line.ts";
import type { TypedPlace } from "../models/typed-place.ts";
import { Resources } from "../resources.ts";

/**
 * Where the commands of a terminal start and end, also of those whose lines left the mirror's buffer. A line's number counts from the
 * terminal's first line, so it stays the same when the line leaves the buffer.
 */
export class MirrorCommands {
  private readonly terminal: XtermTerminal;
  private readonly removed: () => number;
  private commands: MirrorCommand[] = [];
  private running: MirrorCommand | null = null;

  /** `removed` tells how many lines left the buffer. */
  public constructor(terminal: XtermTerminal, removed: () => number) {
    this.terminal = terminal;
    this.removed = removed;
  }

  /** Runs when the mirror drew everything up to the start of the output. `row` is where the command's line starts. */
  public start(id: number, row: number, text: string | null = null, startedAt: number | null = null, isHidden: boolean = false, typed?: TypedPlace): void {
    this.running = null;
    const line: MirrorLine | null = this.lineAt(row);
    const output: MirrorLine | null = this.lineAt(this.cursor);
    if (Object.isNull(line) || Object.isNull(output))
      return;
    const command: MirrorCommand = new MirrorCommand(id, line, output, text, startedAt, isHidden, typed);
    this.commands.push(command);
    this.running = command;
    // A line that leaves the buffer at its top is stored and kept; one that is cleared before that is gone.
    line.onLost(() => {
      const left: number = line.number - this.removed();
      if (left > 0 || left === 0 && this.terminal.buffer.normal.baseY < Resources.scrollback)
        this.forget(command);
    });
    for (const oldest of this.commands.slice(0, -Resources.maximumMirrorCommands))
      this.forget(oldest);
  }

  public end(exitCode: number | null, endedAt: number | null = null): void {
    const command: MirrorCommand | null = this.running;
    this.running = null;
    if (Object.isNull(command))
      return;
    command.end = this.lineAt(this.cursor + (this.terminal.buffer.normal.cursorX > 0 ? 1 : 0))
      ?? new MirrorLine(this.removed() + this.cursor, undefined);
    const column: number = this.terminal.buffer.normal.cursorX;
    command.endLength = column > 0 ? this.terminal.buffer.normal.getLine(this.cursor)?.translateToString(false, 0, column).length ?? null : null;
    command.exitCode = exitCode;
    command.endedAt = endedAt;
  }

  /** The commands from a line on, oldest first, with their lines numbered by `toLine`. */
  public list(from: number, toLine: (number: number) => number): readonly ListedCommand[] {
    return this.commands.filter(t => t.line.number >= from).map(t => ({ commandId: t.id, line: toLine(t.line.number), text: t.text, startedAt: t.startedAt,
      endedAt: t.endedAt, isRunning: t === this.running, exitCode: t.exitCode }));
  }

  public get isRunning(): boolean {
    return !Object.isNull(this.running);
  }

  public get runningText(): string | null {
    return this.running?.text ?? null;
  }

  /** What to keep of the commands beside their lines, by the number of the line it stands before. Hidden commands leave nothing. */
  public marksBetween(start: number, end: number): ReadonlyMap<number, readonly KeptMark[]> {
    const marks: Map<number, KeptMark[]> = new Map<number, KeptMark[]>();
    const add: (line: MirrorLine | null, mark: KeptMark) => void = (line, mark) => {
      if (Object.isNull(line) || line.number < start || line.number >= end)
        return;
      const own: KeptMark[] = marks.get(line.number) ?? [];
      own.push(mark);
      marks.set(line.number, own);
    };
    for (const command of this.commands.filter(t => !t.isHidden)) {
      add(command.line, {
        kind: "Line", text: command.text, startedAt: command.startedAt, parts: command.typed.parts.map(t => [t.line, t.column] as const), rightPrompt: command.typed.rightPrompt
      });
      add(command.output, { kind: "Output" });
      add(command.end, { kind: "End", exitCode: command.exitCode, endedAt: command.endedAt });
    }
    return marks;
  }

  /** The lines of hidden commands and of their output, each from a number up to another. */
  public hiddenBetween(start: number, end: number): readonly (readonly [number, number])[] {
    return this.commands.filter(t => t.isHidden && t.line.number < end && (t.end?.number ?? end) > start).map(t => [t.line.number, t.end?.number ?? end]);
  }

  public find(id: number): MirrorCommand | null {
    return this.commands.find(t => t.id === id) ?? null;
  }

  /** The command before or after another one; without one, the last before a line or the first from it on. */
  public next(id: number | null, number: number, isUp: boolean): MirrorCommand | null {
    const index: number = Object.isNull(id) ? -1 : this.commands.findIndex(t => t.id === id);
    return (index >= 0 ? this.commands[index + (isUp ? -1 : 1)]
      : isUp ? this.commands.findLast(t => t.line.number < number) : this.commands.find(t => t.line.number >= number)) ?? null;
  }

  public between(start: number, end: number, toRow: (number: number) => number): readonly TerminalCommandPlace[] {
    return this.commands.filter(t => t.line.number >= start && t.line.number < end)
      .map(t => new TerminalCommandPlace(t.id, toRow(t.line.number), !Object.isNull(t.end), t.exitCode, t.typed.parts, t.typed.rightPrompt, t.text));
  }

  /** Reads the numbers again after the buffer's lines were wrapped anew, before any of them leaves it. */
  public renumber(): void {
    for (const command of this.commands)
      command.endLength = null;
    for (const line of this.commands.flatMap(t => t.lines)) {
      const row: number | null = line.index;
      if (!Object.isNull(row))
        line.renumber(this.removed() + row);
    }
  }

  /** Forgets the commands whose lines were erased with the lines before `number`. */
  public forgetBefore(number: number): void {
    for (const command of this.commands.filter(t => t.line.number < number))
      this.forget(command);
  }

  private get cursor(): number {
    const buffer: IBuffer = this.terminal.buffer.normal;
    return buffer.baseY + buffer.cursorY;
  }

  private lineAt(row: number): MirrorLine | null {
    const marker: IMarker | undefined = this.terminal.buffer.active.type === Resources.normalBufferType
      ? this.terminal.registerMarker(row - this.cursor)
      : undefined;
    return Object.isUndefined(marker) ? null : new MirrorLine(this.removed() + row, marker);
  }

  private forget(command: MirrorCommand): void {
    this.commands = this.commands.filter(t => t !== command);
    if (this.running === command)
      this.running = null;
    for (const line of command.lines)
      line.dispose();
  }
}
