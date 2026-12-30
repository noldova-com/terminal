/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../resources.ts";

/** Tells whether the text's last line has a plain word for a password and ends in a colon. What this finds is a prompt for a secret, whatever the other watches say. */
export class PlainPromptWatch {
  /** The end of the line, long enough for a word that is still arriving. */
  private rest: string = String.empty;
  private hasWord: boolean = false;
  private hasColon: boolean = false;

  public get isAsking(): boolean {
    return this.hasWord && this.hasColon;
  }

  public reset(): void {
    this.rest = String.empty;
    this.hasWord = false;
    this.hasColon = false;
  }

  public read(text: string): void {
    const start: number = text.lastIndexOf(Resources.lineFeed) + 1;
    if (start > 0)
      this.reset();
    const line: string = text.slice(start);
    const read: string = this.rest + line;
    this.hasWord ||= Resources.plainSecretWordPattern.test(read);
    if (line.trim().length > 0)
      this.hasColon = Resources.plainPromptEndPattern.test(line);
    this.rest = read.slice(-Resources.maximumPlainSecretWordLength);
  }
}
