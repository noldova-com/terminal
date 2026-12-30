/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalCommandPlace } from "@noldova/terminal.protocol";
import type { IBuffer, IBufferLine, IDecoration, IDisposable, IMarker, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import { BufferRows } from "./buffer-rows.ts";
import type { CommandColoring } from "./command-coloring.ts";

type Place = { readonly id: number; readonly marker: IMarker; hasEnded: boolean; exitCode: number | null; failed: IDecoration | undefined };

/** Where the commands of a pane start among the lines it has now, which of them failed, and which one the person is at. */
export class CommandPlaces {
  private static readonly maximum: number = 1_000;
  /** Ctrl+C, or a reader such as `head` that had enough: the person or the next program stopped it, so it didn't fail. */
  private readonly terminal: Terminal;
  private readonly coloring: CommandColoring | null;
  private readonly resizing: IDisposable;
  private readonly places: Map<number, Place> = new Map<number, Place>();
  private input: IMarker | undefined = undefined;
  private running: number | null = null;
  private isMarked: boolean = false;
  private current: number | null = null;
  private mark: IDecoration | undefined = undefined;

  public constructor(terminal: Terminal, coloring: CommandColoring | null = null) {
    this.terminal = terminal;
    this.coloring = coloring;
    this.resizing = terminal.onResize(() => this.drawMark());
  }

  /** Whether the shell says where its commands are. */
  public get hasMarks(): boolean {
    return this.isMarked;
  }

  public get currentId(): number | null {
    return this.current;
  }

  /** The command to copy from when none is chosen: the last one that ended, or the one that runs. */
  public get newestId(): number | null {
    const sorted: readonly Place[] = this.sorted();
    return (sorted.findLast(t => t.hasEnded) ?? sorted.at(-1))?.id ?? null;
  }

  public has(id: number): boolean {
    return this.places.has(id);
  }

  public startInput(): void {
    this.isMarked = true;
    this.input?.dispose();
    this.input = this.isNormal ? this.terminal.registerMarker(0) : undefined;
  }

  public start(id: number): void {
    const marker: IMarker | undefined = this.input?.isDisposed === false ? this.input : this.isNormal ? this.terminal.registerMarker(this.lineStart()) : undefined;
    this.input = undefined;
    this.running = id;
    if (!Object.isUndefined(marker))
      this.keep(id, marker, false, null);
  }

  public end(exitCode: number | null): void {
    const place: Place | undefined = Object.isNull(this.running) ? undefined : this.places.get(this.running);
    this.running = null;
    if (Object.isUndefined(place))
      return;
    place.hasEnded = true;
    place.exitCode = exitCode;
    this.drawFailed(place);
  }

  /** Adds a command whose line starts `rowsAbove` rows above the cursor. */
  public add(place: TerminalCommandPlace, rowsAbove: number): void {
    const marker: IMarker | undefined = this.isNormal ? this.terminal.registerMarker(-rowsAbove) : undefined;
    if (!Object.isUndefined(marker))
      this.keep(place.commandId, marker, place.hasEnded, place.exitCode);
    if (!place.hasEnded)
      this.running = place.commandId;
    this.coloring?.add(place.parts, place.rightPrompt, rowsAbove, place.text);
  }

  /** The text of the added commands is there. */
  public finishAdding(): void {
    this.coloring?.colorEntered();
  }

  public clear(): void {
    this.coloring?.clear();
    this.forget();
  }

  private forget(): void {
    for (const place of [...this.places.values()])
      place.marker.dispose();
    this.places.clear();
    this.input?.dispose();
    this.input = undefined;
    this.running = null;
  }

  public dispose(): void {
    this.resizing.dispose();
    this.mark?.dispose();
    this.forget();
  }

  /** The command above or below the one the person is at, or above or below the view. Null when these lines have none. */
  public next(isUp: boolean): number | null {
    const buffer: IBuffer = this.terminal.buffer.active;
    const place: Place | undefined = Object.isNull(this.current) ? undefined : this.places.get(this.current);
    const isAtEnd: boolean = buffer.viewportY >= buffer.baseY;
    if (!isUp && isAtEnd && Object.isUndefined(place))
      return null;
    const from: number = place?.marker.line ?? (isUp && isAtEnd ? Number.MAX_SAFE_INTEGER : isUp ? buffer.viewportY : buffer.viewportY - 1);
    const sorted: readonly Place[] = this.sorted();
    return (isUp ? sorted.findLast(t => t.marker.line < from) : sorted.find(t => t.marker.line > from))?.id ?? null;
  }

  /** The first or the last command of these lines. */
  public edgeId(isUp: boolean): number | null {
    return this.sorted().at(isUp ? 0 : -1)?.id ?? null;
  }

  /** The command whose line or output is on this row of the screen. */
  public at(row: number): number | null {
    const line: number = this.terminal.buffer.active.viewportY + row;
    return this.isNormal ? this.sorted().findLast(t => t.marker.line <= line)?.id ?? null : null;
  }

  public choose(id: number | null, isShown: boolean): void {
    this.current = id;
    const place: Place | undefined = Object.isNull(id) ? undefined : this.places.get(id);
    this.drawMark();
    const buffer: IBuffer = this.terminal.buffer.active;
    if (isShown && !Object.isUndefined(place) && (place.marker.line < buffer.viewportY || place.marker.line >= buffer.viewportY + this.terminal.rows))
      this.terminal.scrollToLine(Math.max(0, place.marker.line - 1));
  }

  /** What stands on the command's line, with the prompt. */
  public textOf(id: number): string {
    const line: number = this.places.get(id)?.marker.line ?? -1;
    return line < 0 ? "" : Array.from({ length: this.rowsOf(line) }, (_, t) => this.terminal.buffer.active.getLine(line + t)?.translateToString() ?? "").join("").trim();
  }

  private get isNormal(): boolean {
    return this.terminal.buffer.active.type !== Resources.alternateBuffer;
  }

  private sorted(): readonly Place[] {
    return [...this.places.values()].sort((a, b) => a.marker.line - b.marker.line);
  }

  private keep(id: number, marker: IMarker, hasEnded: boolean, exitCode: number | null): void {
    this.isMarked = true;
    this.places.get(id)?.marker.dispose();
    const place: Place = { id, marker, hasEnded, exitCode, failed: undefined };
    this.places.set(id, place);
    marker.onDispose(() => {
      if (this.places.get(id) === place)
        this.places.delete(id);
    });
    this.drawFailed(place);
    if (this.current === id)
      this.drawMark();
    for (const oldest of this.sorted().slice(0, -CommandPlaces.maximum))
      oldest.marker.dispose();
  }

  private drawFailed(place: Place): void {
    if (!place.hasEnded || Object.isNull(place.exitCode) || Resources.stoppedExitCodes.includes(place.exitCode) || !Object.isUndefined(place.failed))
      return;
    const text: string = `Failed with exit code ${place.exitCode}`;
    place.failed = this.terminal.registerDecoration({ marker: place.marker, x: 0, width: 1, layer: "top" });
    place.failed?.onRender(t => {
      t.classList.add("nol-terminal-failed");
      t.role = "img";
      t.ariaLabel = text;
      t.title = text;
    });
  }

  private drawMark(): void {
    this.mark?.dispose();
    this.mark = undefined;
    const place: Place | undefined = Object.isNull(this.current) ? undefined : this.places.get(this.current);
    if (Object.isUndefined(place) || !this.isNormal)
      return;
    this.mark = this.terminal.registerDecoration({ marker: place.marker, x: 0, width: this.terminal.cols, height: this.rowsOf(place.marker.line), layer: "top" });
    this.mark?.onRender(t => t.classList.add("nol-terminal-command-mark"));
  }

  private rowsOf(line: number): number {
    let rows: number = 1;
    while (rows < this.terminal.rows && BufferRows.lineAt(this.terminal.buffer.active, line + rows)?.isWrapped === true)
      rows++;
    return rows;
  }

  private lineStart(): number {
    const buffer: IBuffer = this.terminal.buffer.active;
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
