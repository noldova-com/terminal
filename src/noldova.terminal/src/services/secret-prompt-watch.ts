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
 * Tells whether the line that is being printed asks for a secret. It reads the line as it arrives, so it makes no difference in which pieces the text comes.
 * A prompt that ends in a colon holds until its line ends. One that ends in a question mark does too, unless the question itself offers yes and no.
 */
export class SecretPromptWatch {
  private readonly words: RegExp;
  private readonly takesQuestions: boolean;
  /** What of the row still has to be read: its end before a word is found, and what follows the word or the question mark after that. */
  private rest: string = String.empty;
  private hasWord: boolean = false;
  private isQuestion: boolean = false;
  private isHeld: boolean = false;

  /** Without questions, only a colon makes a prompt, and a word that a question mark follows is let go. */
  public constructor(words: RegExp, takesQuestions: boolean) {
    this.words = words;
    this.takesQuestions = takesQuestions;
  }

  public get isAsking(): boolean {
    return this.isHeld || this.isQuestion;
  }

  /** Starts afresh: the line has ended, or the program that printed it is over. */
  public reset(): void {
    this.isHeld = false;
    this.startRow();
  }

  /** Reads text without a real line end; a line feed in it starts the row again, as a carriage return does. */
  public read(text: string): void {
    for (const [index, row] of text.split(Resources.lineFeed).entries()) {
      if (index > 0) {
        this.isHeld ||= this.isQuestion;
        this.startRow();
      }
      if (this.isHeld)
        return;
      this.rest = PlacedText.compose(this.rest + row);
      let isMoving: boolean = true;
      while (isMoving)
        isMoving = this.readNext();
      this.rest = this.rest.slice(-Resources.maximumSecretPromptLength);
    }
  }

  private startRow(): void {
    this.rest = String.empty;
    this.hasWord = false;
    this.isQuestion = false;
  }

  /** Whether it got further, so that there may be more to read. */
  private readNext(): boolean {
    if (this.isQuestion)
      return this.readAnswers();
    return this.hasWord ? this.readEnd() : this.readWord();
  }

  private readWord(): boolean {
    const word: RegExpExecArray | null = this.words.exec(this.rest);
    // A word at the very end can be the start of a longer one.
    if (Object.isNull(word) || word.index + word[0].length === this.rest.length)
      return false;
    this.hasWord = true;
    this.rest = this.rest.slice(word.index + word[0].length);
    return true;
  }

  private readEnd(): boolean {
    const end: RegExpExecArray | null = Resources.secretPromptEndPattern.exec(this.rest);
    if (Object.isNull(end))
      return false;
    this.rest = this.rest.slice(end.index + end[0].length);
    this.isHeld = Resources.secretColonPattern.test(end[0]);
    this.isQuestion = this.takesQuestions && Resources.secretQuestionPattern.test(end[0]);
    this.hasWord = this.isHeld || this.isQuestion;
    return !this.isHeld;
  }

  private readAnswers(): boolean {
    const answers: RegExpExecArray | null = Resources.yesNoAnswersPattern.exec(this.rest);
    if (Object.isNull(answers)) {
      this.isHeld = !Resources.yesNoAnswersStartPattern.test(this.rest);
      return false;
    }
    this.rest = this.rest.slice(answers[0].length);
    this.isQuestion = false;
    this.hasWord = false;
    return true;
  }
}
