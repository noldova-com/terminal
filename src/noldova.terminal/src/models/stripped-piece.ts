/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Text without its escape sequences that a program printed to one screen, the normal or the alternate one. */
export class StrippedPiece {
  public readonly text: string;
  /** Where the last line starts in the text: after its last line feed, or 0. A carriage return alone isn't one, though the text shows a line end for it. */
  public readonly lastLineStart: number;
  /** Whether it was printed to the alternate screen, which full-screen programs draw on. */
  public readonly isAlternate: boolean;

  public constructor(text: string, lastLineStart: number, isAlternate: boolean) {
    this.text = text;
    this.lastLineStart = lastLineStart;
    this.isAlternate = isAlternate;
  }
}
