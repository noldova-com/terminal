/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../resources.ts";

/** Text without its escape sequences that a program printed to one screen, the normal or the alternate one. */
export class StrippedPiece {
  public readonly text: string;
  /** What follows the text's last line feed, or all of it, with a mark wherever the cursor was placed. A carriage return alone is no line feed, though the text shows a line end for it; here it starts the row again, unless the cursor was placed within the row right after it. */
  public readonly lastLine: string;
  /** Whether the text has a line feed. */
  public readonly endsLine: boolean;
  /** Whether it was printed to the alternate screen, which full-screen programs draw on. */
  public readonly isAlternate: boolean;

  public constructor(marked: string, lastLineStart: number, isAlternate: boolean) {
    this.text = marked.replaceAll(Resources.placementMark, String.empty).replaceAll(Resources.placedReturnMark, Resources.lineFeed);
    this.lastLine = marked.slice(lastLineStart).replaceAll(Resources.placedReturnMark, Resources.placementMark);
    this.endsLine = lastLineStart > 0;
    this.isAlternate = isAlternate;
  }
}
