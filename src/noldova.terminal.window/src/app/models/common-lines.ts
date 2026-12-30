/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class CommonLines {
  public readonly rows: number;
  public readonly columns: number;
  private readonly old: readonly string[];
  private readonly next: readonly string[];
  private readonly start: number;
  private readonly lengths: Uint32Array;

  public constructor(old: readonly string[], next: readonly string[], start: number, oldEnd: number, newEnd: number) {
    this.old = old;
    this.next = next;
    this.start = start;
    this.rows = oldEnd - start;
    this.columns = newEnd - start;
    this.lengths = new Uint32Array((this.rows + 1) * (this.columns + 1));
    for (let row = this.rows - 1; row >= 0; row--)
      for (let column = this.columns - 1; column >= 0; column--)
        this.lengths[row * (this.columns + 1) + column] = this.matches(row, column) ? this.lengthAt(row + 1, column + 1) + 1
          : Math.max(this.lengthAt(row + 1, column), this.lengthAt(row, column + 1));
  }

  public lengthAt(row: number, column: number): number {
    return Number(this.lengths[row * (this.columns + 1) + column]);
  }

  public matches(row: number, column: number): boolean {
    return row < this.rows && column < this.columns && this.old[this.start + row] === this.next[this.start + column];
  }
}
