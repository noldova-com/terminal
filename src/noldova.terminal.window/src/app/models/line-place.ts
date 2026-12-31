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
  /** How many rows of the row's own line come before it. */
  public readonly offset: number;
  /** What the last lines show, the cursor's first. */
  public readonly last: readonly string[];

  public constructor(lines: number, rows: number, offset: number, last: readonly string[]) {
    this.lines = lines;
    this.rows = rows;
    this.offset = offset;
    this.last = last;
  }
}
