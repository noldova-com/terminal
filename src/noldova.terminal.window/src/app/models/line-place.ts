/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Where a row stands, counted from the cursor's line: its lines may be wrapped otherwise once they are drawn anew, but not their number. */
export class LinePlace {
  /** How many lines start below the row, down to the cursor's. */
  public readonly lines: number;
  /** How many rows of the row's own line follow it. */
  public readonly rows: number;
  /** How many rows of the row's own line come before it, or null when its start isn't in the terminal. */
  public readonly offset: number | null;
  /** Whether the row's own line went on after a break that isn't there any more. */
  public readonly isJoined: boolean;
  /** How many characters its line holds from the row on. */
  public readonly length: number;

  public constructor(lines: number, rows: number, offset: number | null, isJoined: boolean, length: number) {
    this.lines = lines;
    this.rows = rows;
    this.offset = offset;
    this.isJoined = isJoined;
    this.length = length;
  }
}
