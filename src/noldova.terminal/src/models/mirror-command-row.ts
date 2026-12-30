/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class MirrorCommandRow {
  public readonly offset: number;
  public readonly rowsAbove: number;

  public constructor(offset: number, rowsAbove: number) {
    this.offset = offset;
    this.rowsAbove = rowsAbove;
  }
}
