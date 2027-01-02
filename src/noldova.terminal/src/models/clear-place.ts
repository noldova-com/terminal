/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

/**
 * A place among all that the shells of one terminal print: the number of a shell, which grows from one to the next, and how often a program cleared the terminal in it. Each
 * saved text has one, and each terminal the one up to which it was cleared. A text from before that is shown to nobody, gets nothing more, and goes.
 */
export class ClearPlace {
  public readonly number: number;
  public readonly count: number;

  public constructor(number: number, count: number) {
    this.number = number;
    this.count = count;
  }

  public isBefore(other: ClearPlace | null): boolean {
    return !Object.isNull(other) && (this.number < other.number || this.number === other.number && this.count < other.count);
  }

  /** The later one of two. */
  public static latest(one: ClearPlace, other: ClearPlace | null): ClearPlace {
    return one.isBefore(other) ? other! : one;
  }
}
