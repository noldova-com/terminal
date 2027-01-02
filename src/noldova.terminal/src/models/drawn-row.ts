/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../resources.ts";

/** One row as the terminal shows it, also where its text was drawn over, out of order, or taken out again. */
export class DrawnRow {
  /** A character per column, with its accents. The second column of a wide one is empty. */
  private cells: string[] = [];
  /** What was printed at the row's end and isn't in the cells yet, since most rows are only ever printed on. */
  private ending: string = String.empty;
  private place: number;
  /** Whether the row's start was dropped for its length, so that its columns aren't known. */
  public isCut: boolean = false;
  /** Whether something changed before the row's end, so that the row reads otherwise than what was printed. */
  public isEdited: boolean = false;
  /** The question the row asked that may want a secret, up to its question mark, or null. It stays when the row is cleared, until its own answers yes and no come. */
  public question: string | null = null;
  /** Whether the row was only taken for the one a number names. Its answers yes and no may stand in another row then, so no new question counts in it. */
  public isGuessed: boolean = false;

  public constructor(column: number = 0) {
    this.place = this.clamp(column);
  }

  public get isQuestion(): boolean {
    return !Object.isNull(this.question);
  }

  public get isEmpty(): boolean {
    return this.cells.length === 0 && this.ending.length === 0;
  }

  public get column(): number {
    this.settle();
    return this.place;
  }

  public get text(): string {
    this.settle();
    return DrawnRow.toText(this.cells);
  }

  public get textToCursor(): string {
    this.settle();
    return DrawnRow.toText(this.cells.slice(0, this.place));
  }

  public moveTo(column: number): void {
    this.settle();
    this.place = this.clamp(column);
  }

  public print(text: string): void {
    if (this.ending.length === 0 && this.place !== this.cells.length) {
      this.isEdited ||= this.place < this.cells.length;
      this.draw(text);
      return;
    }
    this.ending += text;
    if (this.ending.length > Resources.drawnRowTrimLength)
      this.settle();
  }

  /** Blanks the columns from the first one up to the last, which isn't among them. */
  public erase(start: number, end: number): void {
    this.settle();
    const last: number = Math.min(end, this.cells.length);
    if (start >= last)
      return;
    for (let index: number = start; index < last; index++)
      this.blank(index);
    if (last === this.cells.length)
      this.cells.length = start;
    // An empty row starts afresh.
    this.isEdited = this.cells.length > 0;
  }

  public insert(count: number): void {
    this.settle();
    if (this.place >= this.cells.length)
      return;
    this.isEdited = true;
    this.cells.splice(this.place, 0, ...DrawnRow.blanks(Math.min(count, Resources.maximumSecretPromptLength)));
    // What is moved past the end is lost, as at a terminal's edge.
    this.cells.length = Math.min(this.cells.length, Resources.drawnRowTrimLength);
  }

  public delete(count: number): void {
    this.settle();
    if (this.place >= this.cells.length)
      return;
    this.isEdited = true;
    this.cells.splice(this.place, count);
  }

  private settle(): void {
    const ending: string = this.ending;
    this.ending = String.empty;
    this.draw(ending);
  }

  private draw(text: string): void {
    for (const character of text) {
      if (character === Resources.tabKey)
        this.place = this.clamp(this.place + Resources.tabWidth - this.place % Resources.tabWidth);
      else if (Resources.joiningCharacters.test(character))
        this.join(character);
      else
        this.set(character, Resources.wideCharacters.test(character));
    }
  }

  /** An accent belongs to the character before the cursor. */
  private join(character: string): void {
    const index: number = this.cells[this.place - 1] === String.empty ? this.place - 2 : this.place - 1;
    const cell: string | undefined = this.cells[index];
    if (!Object.isUndefined(cell) && cell.length < Resources.maximumCellLength)
      this.cells[index] = cell + character;
  }

  private set(character: string, isWide: boolean): void {
    this.cells.push(...DrawnRow.blanks(this.place - this.cells.length));
    this.blank(this.place);
    this.cells[this.place++] = character;
    if (isWide) {
      this.blank(this.place);
      this.cells[this.place++] = String.empty;
    }
    this.trim();
  }

  /** Drops the start of a row that got too long. */
  private trim(): void {
    if (this.cells.length <= Resources.drawnRowTrimLength)
      return;
    const dropped: number = this.cells.length - Resources.maximumSecretPromptLength;
    this.cells = this.cells.slice(dropped);
    this.place = Math.max(this.place - dropped, 0);
    this.isCut = true;
  }

  private clamp(column: number): number {
    return Math.min(Math.max(column, 0), Math.max(this.cells.length, Resources.maximumSecretPromptLength));
  }

  /** Blanks a column, and with it the other half of a wide character. */
  private blank(index: number): void {
    if (index > 0 && this.cells[index] === String.empty)
      this.cells[index - 1] = Resources.blankCell;
    if (this.cells[index + 1] === String.empty)
      this.cells[index + 1] = Resources.blankCell;
    if (index < this.cells.length)
      this.cells[index] = Resources.blankCell;
  }

  private static blanks(count: number): readonly string[] {
    return Array.from({ length: Math.max(count, 0) }, () => Resources.blankCell);
  }

  private static toText(cells: readonly string[]): string {
    return cells.join(String.empty);
  }
}
