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

/** Tells whether what a full-screen program printed last asks for a secret. */
export class FullScreenPromptWatch {
  private rest: string = String.empty;
  private hasWord: boolean = false;

  public get isAsking(): boolean {
    return this.hasWord && Resources.fullScreenPromptEndPattern.test(this.rest);
  }

  public reset(): void {
    this.rest = String.empty;
    this.hasWord = false;
  }

  public read(text: string): void {
    const start: number = text.lastIndexOf(Resources.lineFeed) + 1;
    if (start > 0)
      this.reset();
    const row: string = PlacedText.compose(this.rest + text.slice(start));
    // A word at the very end can be the start of a longer one.
    const word: RegExpExecArray | null = Resources.secretWordPattern.exec(row);
    this.hasWord ||= !Object.isNull(word) && word.index + word[0].length < row.length;
    this.rest = FullScreenPromptWatch.joinEndingBlanks(row).slice(-Resources.maximumSecretPromptLength);
  }

  /** Blanks after a prompt don't end it, however many are drawn, so one stands for all of them. A mark alone stays, since a word may go on after it. */
  private static joinEndingBlanks(row: string): string {
    let end: number = row.length;
    let hasBlank: boolean = false;
    for (; end > 0; end--) {
      const character: string = row.charAt(end - 1);
      const isBlank: boolean = character.trim().length === 0;
      if (!isBlank && character !== Resources.placementMark)
        break;
      hasBlank ||= isBlank;
    }
    return hasBlank ? row.slice(0, end) + Resources.blankCell : row;
  }
}
