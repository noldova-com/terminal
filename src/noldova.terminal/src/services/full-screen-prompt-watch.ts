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
    this.rest = row.slice(-Resources.maximumSecretPromptLength);
  }
}
