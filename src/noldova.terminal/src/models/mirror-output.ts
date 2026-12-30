/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalLine } from "@noldova/terminal.protocol";

/** A part of a command's output: the lines themselves, or, for lines that left the mirror, where they are stored. */
export class MirrorOutput {
  public readonly lines: readonly TerminalLine[];
  public readonly stored: number | null;
  public readonly count: number;
  public readonly isLast: boolean;
  public readonly lastLength: number | null;

  public constructor(lines: readonly TerminalLine[], stored: number | null, count: number, isLast: boolean, lastLength: number | null) {
    this.lines = lines;
    this.stored = stored;
    this.count = count;
    this.isLast = isLast;
    this.lastLength = lastLength;
  }
}
