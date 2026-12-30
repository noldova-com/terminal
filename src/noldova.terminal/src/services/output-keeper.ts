/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IBuffer, IBufferLine, IMarker, Terminal as XtermTerminal } from "@xterm/headless";

import type { KeptMark, KeptRecord } from "../models/kept-text.ts";
import { BufferRows } from "./buffer-rows.ts";
import type { KeptOutput } from "./kept-output.ts";
import { MirrorLine } from "../models/mirror-line.ts";
import type { MirrorCommands } from "./mirror-commands.ts";
import type { TerminalLineReader } from "./terminal-line-reader.ts";

/**
 * Writes a terminal's text for the next start: the lines that leave the mirror's buffer, and the buffer itself. It leaves out full-screen
 * programs, commands typed with a space before them with their output, and the line at the prompt that isn't entered yet.
 */
export class OutputKeeper {
  private static readonly batchLines: number = 2_000;

  private readonly terminal: XtermTerminal;
  private readonly reader: TerminalLineReader;
  private readonly commands: MirrorCommands;
  private readonly removed: () => number;
  private readonly output: KeptOutput;
  private batch: string[] = [];
  private batchStart: number = 0;
  private prompt: IMarker | undefined = undefined;
  private unused: IMarker | undefined = undefined;
  private isHiding: boolean = false;
  private shell: { readonly line: MirrorLine; readonly note: string } | null = null;
  /** What hidden commands printed after a clear, when the mirror no longer knows them. */
  private leftovers: { readonly from: MirrorLine; to: MirrorLine | null }[] = [];

  public constructor(terminal: XtermTerminal, reader: TerminalLineReader, commands: MirrorCommands, removed: () => number, output: KeptOutput) {
    this.terminal = terminal;
    this.reader = reader;
    this.commands = commands;
    this.removed = removed;
    this.output = output;
  }

  /** Takes a line that leaves the buffer, as JSON. */
  public store(number: number, line: string): void {
    if (this.batch.length === 0)
      this.batchStart = number;
    this.batch.push(line);
    if (this.batch.length >= OutputKeeper.batchLines)
      this.flush();
  }

  public flush(): void {
    const batch: readonly string[] = this.batch;
    this.batch = [];
    this.output.append(this.toText(this.batchStart, batch, false));
  }

  public startPrompt(): void {
    this.prompt?.dispose();
    this.prompt = this.markCursor();
  }

  /** A new shell starts here, below the text of the one before: it isn't kept until the person runs something in it. */
  public startUnused(note: string): void {
    this.shell = { line: this.lineAt(this.terminal.buffer.normal.cursorY), note };
    this.unused?.dispose();
    this.unused = this.markCursor();
  }

  public use(): void {
    this.unused?.dispose();
    this.unused = undefined;
  }

  public startCommand(isHidden: boolean): void {
    this.use();
    this.endCommand();
    this.isHiding = isHidden;
    this.prompt?.dispose();
    this.prompt = undefined;
  }

  public endCommand(): void {
    this.isHiding = false;
    const last: { to: MirrorLine | null } | undefined = this.leftovers.at(-1);
    if (Object.isUndefined(last) || !Object.isNull(last.to))
      return;
    const buffer: IBuffer = this.terminal.buffer.normal;
    last.to = this.lineAt(buffer.cursorY + (buffer.cursorX > 0 ? 1 : 0));
  }

  /** Reads the numbers again after the buffer's lines were wrapped anew. */
  public renumber(): void {
    for (const line of [...this.leftovers.flatMap(t => Object.isNull(t.to) ? [t.from] : [t.from, t.to]), ...Object.isNull(this.shell) ? [] : [this.shell.line]])
      if (!Object.isNull(line.index))
        line.renumber(this.removed() + line.index);
  }

  public save(isClosed: boolean): void {
    this.flush();
    const buffer: IBuffer = this.terminal.buffer.normal;
    let end: number = buffer.baseY + buffer.cursorY + (buffer.cursorX > 0 ? 1 : 0);
    for (const marker of [this.prompt, this.unused])
      if (!Object.isUndefined(marker) && !marker.isDisposed)
        end = Math.min(end, marker.line);
    const lines: string[] = [];
    for (let row: number = 0; row < end; row++) {
      const line: IBufferLine | undefined = buffer.getLine(row);
      if (!Object.isUndefined(line))
        lines.push(JSON.stringify(this.reader.read(line, BufferRows.lineAt(buffer, row + 1)?.isWrapped === true).toJson()));
    }
    const isUnused: boolean = !Object.isUndefined(this.unused) && !this.unused.isDisposed;
    this.output.save({ isClosed, isRunning: !isUnused && this.commands.isRunning, running: isUnused ? null : this.commands.runningText },
      this.toText(this.removed(), lines, true));
  }

  public get isAtPrompt(): boolean {
    return this.prompt?.isDisposed === false;
  }

  public clear(): void {
    this.batch = [];
    this.shell = null;
    // The mirror forgets a command whose line is cleared; what a hidden one prints after that stays hidden.
    this.leftovers = this.isHiding ? [{ from: new MirrorLine(this.removed(), this.terminal.registerMarker(-this.terminal.buffer.normal.cursorY)), to: null }] : [];
    this.output.clear();
  }

  public close(): void {
    this.output.close();
  }

  private toText(start: number, lines: readonly string[], isLast: boolean): string {
    const end: number = start + lines.length;
    const marks: Map<number, readonly KeptMark[]> = new Map<number, readonly KeptMark[]>(this.commands.marksBetween(start, isLast ? end + 1 : end));
    if (!Object.isNull(this.shell))
      marks.set(this.shell.line.number, [...marks.get(this.shell.line.number) ?? [], { kind: "Shell", note: this.shell.note }]);
    const hidden: readonly (readonly [number, number])[] = [...this.commands.hiddenBetween(start, end),
      ...this.leftovers.map(t => [t.from.number, t.to?.number ?? end] as const)];
    const toRecord: (record: KeptRecord) => string = t => `${JSON.stringify(t)}\n`;
    let text: string = String.empty;
    for (let number: number = start; number < end; number++) {
      const own: readonly KeptMark[] | undefined = marks.get(number);
      if (hidden.some(([from, to]) => number >= from && number < to)) {
        const ends: readonly KeptMark[] = own?.filter(t => t.kind === "End" || t.kind === "Shell") ?? [];
        text += ends.length === 0 ? String.empty : toRecord({ marks: ends });
        continue;
      }
      text += `{"line":${lines[number - start] ?? "null"}${Object.isUndefined(own) ? String.empty : `,"marks":${JSON.stringify(own)}`}}\n`;
    }
    const last: readonly KeptMark[] = isLast ? (marks.get(end) ?? []).filter(t => t.kind !== "Line") : [];
    return last.length === 0 ? text : text + toRecord({ marks: last });
  }

  /** A row of the screen, counted from its top. */
  private lineAt(row: number): MirrorLine {
    const buffer: IBuffer = this.terminal.buffer.normal;
    return new MirrorLine(this.removed() + buffer.baseY + row, this.terminal.registerMarker(row - buffer.cursorY));
  }

  private markCursor(): IMarker | undefined {
    return this.terminal.buffer.active.type === "normal" ? this.terminal.registerMarker(0) : undefined;
  }
}
