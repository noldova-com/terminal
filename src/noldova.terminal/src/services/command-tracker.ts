/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { MarkKind } from "../enums/mark-kind.ts";
import { RightPromptSpan } from "../models/right-prompt-span.ts";
import type { ShellMark } from "../models/shell-mark.ts";
import { TrackedCommand } from "../models/tracked-command.ts";
import { Resources } from "../resources.ts";

export class CommandTracker {
  private readonly read: (start: number, end: number) => string;
  private promptOffset: number | null = null;
  private lineOffset: number | null = null;
  private promptText: string | null = null;
  private promptStart: number | null = null;
  private canRedraw: boolean = false;
  private redrawFrom: number | null = null;
  private current: TrackedCommand | null = null;
  private hasTypedAhead: boolean = false;
  /** The lines sent while the shell didn't read one, which it or the program it runs may still have to read. */
  private linesAhead: number = 0;
  /** Those of them sent while the prompt now being drawn is, which a prompt only drawn again reads itself. */
  private linesWhileDrawing: number = 0;
  /** Whether one of them may be the line this prompt reads. */
  private readsLineAhead: boolean = false;
  private isLineRead: boolean = false;
  private promptEndedAt: number = 0;
  private rightPromptSpans: RightPromptSpan[] = [];

  public hasMarks: boolean = false;
  public isAtPrompt: boolean = false;
  public isDrawingPrompt: boolean = false;
  public hasEnteredLine: boolean = false;
  public cwd: string | null = null;
  public path: string | null = null;
  public isPathReset: boolean = false;
  public temporaryFolder: string | null = null;
  public home: string | null = null;
  public modulePath: string | null = null;
  public isModulePathReset: boolean = false;
  public names: ReadonlySet<string> | null = null;
  public isNamesReset: boolean = false;
  public builtins: ReadonlySet<string> | null = null;
  public hasOptionsBinding: boolean = false;
  public hasFolderBinding: boolean = false;
  public isLoaded: boolean = false;
  public lastCommand: TrackedCommand | null = null;
  public prompts: number = 0;
  public commandMarks: number = 0;

  public constructor(read: (start: number, end: number) => string) {
    this.read = read;
  }

  public get runningCommand(): TrackedCommand | null {
    return this.current;
  }

  public get promptEndOffset(): number | null {
    return this.isAtPrompt ? this.lineOffset : null;
  }

  public get rightPrompts(): readonly RightPromptSpan[] {
    return this.rightPromptSpans;
  }

  public get promptIdentity(): number | null {
    return this.isAtPrompt ? this.promptOffset : null;
  }

  public get isWaitingAtPrompt(): boolean {
    return this.isAtPrompt && !this.hasEnteredLine;
  }

  /** Whether the shell waits at its prompt with no line left that it may still run, or, before its first mark, whether no line was sent to it yet. */
  public get isWaitingForLine(): boolean {
    return this.hasMarks ? this.readsNextLine : this.linesAhead === 0;
  }

  /** A shell starts a line it already has right away, so the lines sent ahead of a prompt that has stood for a while went to a program. */
  private get readsNextLine(): boolean {
    return this.isAtPrompt && !this.isLineRead && (!this.readsLineAhead || performance.now() - this.promptEndedAt >= Resources.lineAheadMilliseconds);
  }

  public enterLine(): void {
    this.countLine();
    if (this.isDrawingPrompt)
      this.linesWhileDrawing++;
    if (this.isWaitingAtPrompt)
      this.hasEnteredLine = true;
    else
      this.hasTypedAhead = true;
  }

  public apply(mark: ShellMark): void {
    if (mark.kind === MarkKind.Loaded) {
      this.isLoaded = true;
      return;
    }
    this.hasMarks = true;
    switch (mark.kind) {
      case MarkKind.PromptStart:
        this.redrawFrom = this.canRedraw ? this.lineOffset : null;
        this.canRedraw = false;
        this.isAtPrompt = false;
        this.isDrawingPrompt = true;
        this.promptStart = mark.offset;
        this.linesWhileDrawing = 0;
        this.rightPromptSpans = [];
        this.prompts++;
        break;
      case MarkKind.RightPrompt:
        this.rightPromptSpans.push(new RightPromptSpan(mark.offset));
        break;
      case MarkKind.RightPromptEnd: {
        const last: RightPromptSpan | undefined = this.rightPromptSpans.at(-1);
        if (!Object.isUndefined(last) && Object.isNull(last.end))
          last.end = mark.offset;
        break;
      }
      case MarkKind.PromptEnd:
        this.isDrawingPrompt = false;
        this.endPrompt(mark.offset);
        break;
      case MarkKind.OutputStart:
        this.stopRedraws();
        this.isAtPrompt = false;
        this.isDrawingPrompt = false;
        this.current = new TrackedCommand(mark.offset, true);
        this.commandMarks++;
        break;
      case MarkKind.CommandEnd:
        this.stopRedraws();
        this.commandMarks++;
        this.isDrawingPrompt = true;
        this.end(mark);
        break;
      case MarkKind.Property:
        this.stopRedraws();
        if (mark.value?.startsWith(Resources.cwdProperty) === true)
          this.cwd = mark.value.slice(Resources.cwdProperty.length);
        else if (mark.value?.startsWith(Resources.pathProperty) === true) {
          this.path = mark.value.slice(Resources.pathProperty.length);
          this.isPathReset = false;
        }
        else if (mark.value === Resources.pathReset) {
          this.path = null;
          this.isPathReset = true;
        }
        else if (mark.value?.startsWith(Resources.temporaryFolderProperty) === true)
          this.temporaryFolder = mark.value.slice(Resources.temporaryFolderProperty.length);
        else if (mark.value === Resources.temporaryFolderReset)
          this.temporaryFolder = null;
        else if (mark.value?.startsWith(Resources.homeProperty) === true)
          this.home = mark.value.slice(Resources.homeProperty.length);
        else if (mark.value === Resources.homeReset)
          this.home = null;
        else if (mark.value?.startsWith(Resources.modulePathProperty) === true) {
          this.modulePath = mark.value.slice(Resources.modulePathProperty.length);
          this.isModulePathReset = false;
        }
        else if (mark.value === Resources.modulePathReset) {
          this.modulePath = null;
          this.isModulePathReset = true;
        }
        else if (mark.value?.startsWith(Resources.namesProperty) === true) {
          this.names = new Set(mark.value.slice(Resources.namesProperty.length).split(Resources.namesSeparator).filter(t => t !== String.empty));
          this.isNamesReset = false;
        }
        else if (mark.value === Resources.namesReset) {
          this.names = null;
          this.isNamesReset = true;
        }
        else if (mark.value?.startsWith(Resources.builtinsProperty) === true)
          this.builtins = new Set(mark.value.slice(Resources.builtinsProperty.length).split(Resources.namesSeparator).filter(t => t !== String.empty));
        else if (mark.value === Resources.builtinsReset)
          this.builtins = null;
        else if (mark.value?.startsWith(Resources.optionsProperty) === true)
          this.hasOptionsBinding = mark.value.slice(Resources.optionsProperty.length) === Resources.optionsBound;
        else if (mark.value?.startsWith(Resources.folderKeysProperty) === true)
          this.hasFolderBinding = mark.value.slice(Resources.folderKeysProperty.length) === Resources.folderKeysBound;
        break;
    }
  }

  private countLine(): void {
    if (this.readsNextLine) {
      this.isLineRead = true;
      this.linesAhead = 0;
    }
    else
      this.linesAhead++;
  }

  private endPrompt(offset: number): void {
    const from: number | null = this.canRedraw ? this.lineOffset : this.redrawFrom;
    const drawn: string | null = this.canRedraw ? CommandTracker.lastLine(this.promptText) : this.promptText;
    const isNew: boolean = Object.isNull(from) || Object.isNull(drawn) || CommandTracker.drawing(this.read(from, offset)) !== drawn;
    if (isNew) {
      this.promptOffset = offset;
      this.promptText = Object.isNull(this.promptStart) ? null : CommandTracker.drawing(this.read(this.promptStart, offset));
    }
    this.lineOffset = offset;
    this.promptStart = null;
    this.redrawFrom = null;
    this.canRedraw = true;
    this.isAtPrompt = true;
    this.hasEnteredLine = this.hasTypedAhead;
    this.hasTypedAhead = false;
    if (isNew)
      this.startReading();
    else
      this.readLinesWhileDrawing();
    // A drawing without a start mark is another one too, and takes none of this one's lines.
    this.linesWhileDrawing = 0;
  }

  /** A new prompt reads one of the lines sent ahead, if there are any, and has stood since now. */
  private startReading(): void {
    this.isLineRead = false;
    this.readsLineAhead = this.linesAhead > 0;
    this.linesAhead = Math.max(0, this.linesAhead - 1);
    this.promptEndedAt = performance.now();
  }

  /** The same prompt drawn again still reads the line it read before, and the lines sent while it was drawn went to it. */
  private readLinesWhileDrawing(): void {
    const lines: number = this.linesWhileDrawing;
    this.linesAhead -= lines;
    for (let line: number = 0; line < lines; line++)
      this.countLine();
  }

  private static drawing(text: string): string {
    return text.length > 1 && text.startsWith(Resources.lineFeed) ? text.slice(1) : text;
  }

  private static lastLine(text: string | null): string | null {
    return Object.isNull(text) ? null : text.slice(text.lastIndexOf(Resources.lineFeed) + 1);
  }

  private stopRedraws(): void {
    this.canRedraw = false;
    this.redrawFrom = null;
  }

  private end(mark: ShellMark): void {
    const command: TrackedCommand = this.current ?? new TrackedCommand(this.lineOffset ?? mark.offset, false);
    const exitCode: number | null = !Object.isNull(mark.value) && Resources.commandTrackerExitCode.test(mark.value) ? Number.parseInt(mark.value, Resources.decimalRadix) : null;
    command.end(mark.offset, exitCode, this.cwd);
    this.isAtPrompt = false;
    this.current = null;
    this.lastCommand = command;
  }
}
