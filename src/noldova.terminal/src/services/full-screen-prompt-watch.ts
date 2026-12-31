/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { PlacedText } from "../models/placed-text.ts";
import { Resources } from "../resources.ts";

/**
 * Tells whether a full-screen program asks for a secret. Its screen can hold such words anywhere, so only a prompt that was the last thing printed, or the last in
 * its row, counts. From then on it holds until its line ends, whatever the program draws for what is typed, unless a question turns out to offer yes and no.
 */
export class FullScreenPromptWatch {
  private rest: string = String.empty;
  /** The end of the row without the signs drawn for typed characters. */
  private prompt: string = String.empty;
  private hasSigns: boolean = false;
  private hasWord: boolean = false;
  /** What follows the question mark of a prompt that may still offer yes and no. */
  private answers: string | null = null;
  private isHeld: boolean = false;

  public get isAsking(): boolean {
    return this.isHeld || !Object.isNull(this.answers) || this.isPrompt;
  }

  private get isPrompt(): boolean {
    return this.hasWord && Resources.fullScreenPromptEndPattern.test(this.prompt);
  }

  /** Starts afresh: the line has ended, or the program that printed it is over. */
  public reset(): void {
    this.isHeld = false;
    this.startRow();
  }

  /** Reads text without a real line end; a line feed in it starts the row again, as a carriage return does. */
  public read(text: string): void {
    for (const [index, added] of text.split(Resources.lineFeed).entries()) {
      if (index > 0) {
        this.isHeld ||= !Object.isNull(this.answers);
        this.startRow();
      }
      const row: string = PlacedText.compose(this.rest + added);
      // A word at the very end can be the start of a longer one.
      const word: RegExpExecArray | null = Resources.secretWordPattern.exec(row);
      this.hasWord ||= !Object.isNull(word) && word.index + word[0].length < row.length;
      const prompt: string = FullScreenPromptWatch.removeSigns(row);
      this.hasSigns = prompt.length < row.length;
      this.prompt = prompt.slice(-Resources.maximumSecretPromptLength);
      this.rest = row.slice(-Resources.maximumSecretPromptLength);
      this.hold(added);
    }
  }

  /** Walks back from the end, since a pattern would take far too long on a long row of signs. */
  private static removeSigns(row: string): string {
    let end: number = row.length;
    while (end > 0 && Resources.drawnSignsAndBlanks.includes(row.charAt(end - 1)))
      end--;
    return Resources.drawnSignPattern.test(row.slice(end)) ? row.slice(0, end) : row;
  }

  private startRow(): void {
    this.rest = String.empty;
    this.prompt = String.empty;
    this.hasSigns = false;
    this.hasWord = false;
    this.answers = null;
  }

  private hold(added: string): void {
    if (this.isPrompt) {
      const isQuestion: boolean = !this.hasSigns &&
        Resources.secretQuestionPattern.test(this.rest.replace(Resources.placementsAndBlanks, String.empty).slice(-1));
      this.isHeld ||= !isQuestion;
      this.answers = isQuestion ? String.empty : null;
      return;
    }
    if (Object.isNull(this.answers))
      return;
    this.answers = PlacedText.compose(this.answers + added);
    if (Resources.yesNoAnswersStartPattern.test(this.answers))
      return;
    this.isHeld ||= !Resources.yesNoAnswersPattern.test(this.answers);
    this.answers = null;
  }
}
