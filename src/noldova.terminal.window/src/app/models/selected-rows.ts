/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What is selected in a terminal, and where. */
export class SelectedRows {
  public readonly column: number;
  public readonly row: number;
  /** How many rows further down it ends. */
  public readonly rows: number;
  public readonly endColumn: number;
  public readonly text: string;

  public constructor(column: number, row: number, rows: number, endColumn: number, text: string) {
    this.column = column;
    this.row = row;
    this.rows = rows;
    this.endColumn = endColumn;
    this.text = text;
  }
}
