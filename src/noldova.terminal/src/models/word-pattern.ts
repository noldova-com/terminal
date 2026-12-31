/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

/** Makes a pattern of words find them also when the cursor was placed anywhere within them, which the text has U+0000 for. */
export class WordPattern {
  private static readonly parts: RegExp = / \??|\[[^\]]+\]|./gu;

  /** Takes words separated by `|`; one can have sets of letters, and blanks that needn't be there. */
  public static spread(words: string): string {
    return words.split("|").map(t => WordPattern.spreadWord([...t.matchAll(WordPattern.parts)].map(s => s[0]))).join("|");
  }

  private static spreadWord(parts: readonly string[]): string {
    let pattern: string = String.empty;
    let isAfterLetter: boolean = false;
    for (const part of parts) {
      const isLetter: boolean = !part.startsWith(" ");
      if (isLetter)
        pattern += (isAfterLetter ? "\\u0000?" : String.empty) + part;
      else
        // The cursor may be placed where the blank would be, or beside it.
        pattern += part === " " ? "[ \\u0000]{1,3}" : "[ \\u0000]{0,3}";
      isAfterLetter = isLetter;
    }
    return pattern;
  }
}
