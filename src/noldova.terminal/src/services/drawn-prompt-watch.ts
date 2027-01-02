/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { DrawingFinal } from "../enums/drawing-final.ts";
import { DrawnRow } from "../models/drawn-row.ts";
import { PlacedText } from "../models/placed-text.ts";
import { Resources } from "../resources.ts";
import { FullScreenPromptWatch } from "./full-screen-prompt-watch.ts";
import { PlainPromptWatch } from "./plain-prompt-watch.ts";
import { SecretPromptWatch } from "./secret-prompt-watch.ts";

/**
 * Tells whether a row of one screen that was drawn over, out of order or in part taken out again asks for a secret as the terminal shows it. A row that was only
 * printed on is left to the other watches, which read the text as it comes.
 */
export class DrawnPromptWatch {
  private readonly isAlternate: boolean;
  private readonly questions: SecretPromptWatch = new SecretPromptWatch(Resources.secretWordPattern, true);
  private readonly labels: readonly SecretPromptWatch[] = [
    new SecretPromptWatch(Resources.secretWordPattern, false), new SecretPromptWatch(Resources.plainSecretWordPattern, false)];
  private readonly fullScreen: readonly (FullScreenPromptWatch | PlainPromptWatch)[] = [new FullScreenPromptWatch(), new PlainPromptWatch()];
  /** The rows drawn since the last line feed, by their distance from the one it led to. */
  private readonly rows: Map<number, DrawnRow> = new Map<number, DrawnRow>();
  private current: DrawnRow = new DrawnRow();
  private row: number = 0;
  /** The number the program gave the row at distance 0, once it gave one. */
  private firstNumber: number | null = null;
  private saved: { readonly row: number; readonly column: number } | null = null;
  /** Whether a carriage return is all that came since the last text. Most are followed by a line feed. */
  private isReturning: boolean = false;
  /** Whether a prompt holds until the line ends, whatever is drawn. */
  private isHeld: boolean = false;

  public constructor(isAlternate: boolean) {
    this.isAlternate = isAlternate;
    this.rows.set(0, this.current);
  }

  public get isAsking(): boolean {
    return this.isAlternate ? this.asksFullScreen() : this.isHeld || [...this.rows.values()].some(t => t.isQuestion);
  }

  public reset(): void {
    this.isReturning = false;
    this.startRows(0);
    this.isHeld = false;
  }

  public print(text: string): void {
    this.goBack();
    this.current.print(text);
    this.check();
  }

  /** Reads the controls that have no text: only those that move the cursor count. */
  public readControls(controls: string): void {
    for (const control of controls)
      if (control === Resources.carriageReturn)
        this.isReturning = true;
      else if (control === Resources.backspace)
        this.current.moveTo(this.takeColumn() - 1);
      else if (Resources.rowControls.includes(control))
        this.startRows(this.takeColumn());
  }

  public endLine(): void {
    const column: number = this.isReturning ? 0 : this.current.column;
    this.reset();
    this.current.moveTo(column);
  }

  /** Reads an escape sequence of one character. */
  public readEscape(final: string): void {
    if (final === Resources.saveCursorFinal)
      this.save();
    else if (final === Resources.restoreCursorFinal)
      this.restore();
    else if (Resources.placingEscapeFinals.includes(final))
      this.startRows(final === Resources.fullResetFinal || final === Resources.nextLineFinal ? 0 : this.takeColumn());
  }

  /** Reads a control sequence, whose parameters have no final. */
  public readSequence(parameters: string, final: string): void {
    if (!Resources.drawingSequencePattern.test(parameters + final))
      return;
    const given: string = parameters.replace(Resources.privateParameterStart, String.empty);
    const numbers: readonly number[] = given.split(Resources.sequenceParameterSeparators).map(t => Number.parseInt(t, Resources.decimalRadix) || 0);
    const first: number = Number.parseInt(given, Resources.decimalRadix) || 0;
    const count: number = Math.max(first, 1);
    this.goBack();
    switch (final) {
      case DrawingFinal.Up:
        this.moveTo(this.row - count, this.current.column);
        break;
      case DrawingFinal.PreviousLine:
        this.moveTo(this.row - count, 0);
        break;
      case DrawingFinal.Down:
      case DrawingFinal.DownAlso:
        this.moveTo(this.row + count, this.current.column);
        break;
      case DrawingFinal.NextLine:
        this.moveTo(this.row + count, 0);
        break;
      case DrawingFinal.Forward:
      case DrawingFinal.ForwardAlso:
        this.current.moveTo(this.current.column + count);
        break;
      case DrawingFinal.Back:
        this.current.moveTo(this.current.column - count);
        break;
      case DrawingFinal.Column:
      case DrawingFinal.ColumnAlso:
        this.placeAt(this.row, count - 1);
        break;
      case DrawingFinal.Place:
      case DrawingFinal.PlaceAlso:
        this.placeAt(this.findRow(count), Math.max(numbers[1] ?? 0, 1) - 1);
        break;
      case DrawingFinal.Row:
        this.moveTo(this.findRow(count), this.current.column);
        break;
      case DrawingFinal.NextTab:
        this.current.moveTo((Math.floor(this.current.column / Resources.tabWidth) + count) * Resources.tabWidth);
        break;
      case DrawingFinal.PreviousTab:
        this.current.moveTo((Math.ceil(this.current.column / Resources.tabWidth) - count) * Resources.tabWidth);
        break;
      case DrawingFinal.EraseScreen:
        this.eraseScreen(first);
        break;
      case DrawingFinal.EraseRow:
        this.eraseRow(first);
        break;
      case DrawingFinal.InsertBlanks:
        this.current.insert(count);
        this.check();
        break;
      case DrawingFinal.DeleteCharacters:
        this.current.delete(count);
        this.check();
        break;
      case DrawingFinal.EraseCharacters:
        this.current.erase(this.current.column, this.current.column + count);
        this.check();
        break;
      case DrawingFinal.Save:
        this.save();
        break;
      case DrawingFinal.Restore:
        this.restore();
        break;
      case DrawingFinal.SetMode:
      case DrawingFinal.ResetMode:
        this.switchMode(numbers, final);
        break;
      default:
        // The rows moved, so none is where it was.
        this.startRows(this.current.column);
    }
  }

  private eraseRow(part: number): void {
    const { column }: DrawnRow = this.current;
    this.current.erase(part === 0 ? column : 0, part === 1 ? column + 1 : Number.MAX_SAFE_INTEGER);
    this.check();
  }

  private eraseScreen(part: number): void {
    this.eraseRow(part);
    for (const [row, drawn] of [...this.rows].filter(([t]) => part === 0 ? t > this.row : part === 1 ? t < this.row : t !== this.row))
      this.dropRow(row, drawn);
  }

  private switchMode(numbers: readonly number[], final: string): void {
    if (numbers.includes(Resources.originMode))
      this.startRows(0);
    if (!numbers.includes(Resources.saveCursorMode))
      return;
    if (final === DrawingFinal.SetMode)
      this.save();
    else
      this.restore();
  }

  private save(): void {
    this.saved = { row: this.row, column: this.takeColumn() };
  }

  private restore(): void {
    this.isReturning = false;
    if (Object.isNull(this.saved))
      this.startRows(0);
    else
      this.placeAt(this.saved.row, this.saved.column);
  }

  /** The distance of the row a program gives by its number. Until it has given one, that is the row the cursor is in. */
  private findRow(number: number): number {
    if (Object.isNull(this.firstNumber)) {
      this.firstNumber = number - this.row;
      for (const row of this.rows.values())
        row.isGuessed = !row.isEmpty;
    }
    return number - this.firstNumber;
  }

  /** Places the cursor by a column's number, which says nothing in a row whose start was dropped. */
  private placeAt(row: number, column: number): void {
    if (row === this.row && this.current.isCut)
      this.startRows(column);
    else
      this.moveTo(row, column);
  }

  private moveTo(row: number, column: number): void {
    if (row !== this.row) {
      this.row = row;
      this.current = this.rows.get(row) ?? new DrawnRow();
      this.rows.set(row, this.current);
      // What comes now belongs to what the row shows, although something else was printed between.
      this.current.isEdited ||= !this.current.isEmpty;
      if (this.rows.size > Resources.maximumDrawnRows)
        this.forgetRow();
    }
    this.current.moveTo(column);
  }

  /** Forgets the row that was drawn first, but for the one the cursor is in. */
  private forgetRow(): void {
    for (const [row, drawn] of [...this.rows].filter(([t]) => t !== this.row).slice(0, 1))
      this.dropRow(row, drawn);
  }

  /** A question in a row that is no longer followed can't be answered there, so it holds until the line ends. */
  private dropRow(row: number, drawn: DrawnRow): void {
    this.isHeld ||= drawn.isQuestion;
    this.rows.delete(row);
  }

  /** Goes on where no row is known to have been drawn. */
  private startRows(column: number): void {
    for (const [row, drawn] of [...this.rows])
      this.dropRow(row, drawn);
    this.row = 0;
    this.current = new DrawnRow(column);
    this.rows.set(0, this.current);
    this.firstNumber = null;
    this.saved = null;
  }

  private takeColumn(): number {
    this.goBack();
    return this.current.column;
  }

  private goBack(): void {
    if (!this.isReturning)
      return;
    this.isReturning = false;
    this.placeAt(this.row, 0);
  }

  private check(): void {
    const { isEdited, isQuestion }: DrawnRow = this.current;
    // A row that was cleared and printed anew reads as it was printed, but it can still hold the answers to its question from before.
    if (this.isAlternate || this.isHeld || !isEdited && !isQuestion)
      return;
    const { text }: DrawnRow = this.current;
    if (!Resources.promptEndCharacters.test(text))
      return;
    for (const watch of isEdited ? [this.questions, ...this.labels] : [this.questions]) {
      watch.reset();
      watch.read(text);
    }
    this.isHeld = isEdited && this.labels.some(t => t.isAsking);
    this.checkQuestion(PlacedText.compose(text));
  }

  /** Only its own row answers a question, and only right after the same question: answers that come with another one say nothing about it. */
  private checkQuestion(text: string): void {
    const { question }: DrawnRow = this.current;
    if (this.questions.isAsking) {
      if (!this.current.isGuessed)
        this.current.question ??= DrawnPromptWatch.cutQuestion(text);
    }
    else if (!Object.isNull(question) && text.startsWith(question) && Resources.yesNoAnswersPattern.test(text.slice(question.length)))
      this.current.question = null;
  }

  /** The row up to the question mark that follows its word, or all of it when the word is cut off. */
  private static cutQuestion(text: string): string {
    return Resources.secretQuestionStartPattern.exec(text)?.[0] ?? text;
  }

  /** The prompt can end the row, or have something else after it that was there before, such as the edge of a box. */
  private asksFullScreen(): boolean {
    return this.current.isEdited && [this.current.text, this.current.textToCursor].some(t => this.fullScreen.some(u => {
      u.reset();
      u.read(t);
      return u.isAsking;
    }));
  }
}
