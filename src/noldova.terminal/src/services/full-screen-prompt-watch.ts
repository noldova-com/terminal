/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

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
    const row: string = (this.rest + text.slice(start)).normalize();
    // A word at the very end can be the start of a longer one.
    const word: RegExpExecArray | null = Resources.secretWordPattern.exec(row);
    this.hasWord ||= !Object.isNull(word) && word.index + word[0].length < row.length;
    // Blanks after a prompt don't end it, however many are drawn, so one stands for all of them.
    this.rest = row.replace(Resources.endingBlanksPattern, Resources.blankCell).slice(-Resources.maximumSecretPromptLength);
  }
}
