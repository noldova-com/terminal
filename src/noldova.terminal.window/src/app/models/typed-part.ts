/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Where one line of a typed command starts after its prompt. */
export class TypedPart {
  /** Counted from the line the command starts on. */
  public readonly line: number;
  /** Counted from the line's first cell, also when the line wraps before it. */
  public readonly column: number;

  public constructor(line: number, column: number) {
    this.line = line;
    this.column = column;
  }
}
