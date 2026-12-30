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

  public constructor(lines: number, rows: number) {
    this.lines = lines;
    this.rows = rows;
  }
}
