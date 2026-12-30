/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Where a row stands while the terminal is drawn anew: so many rows after the start of a stored page. */
export class PagePlace {
  /** The number of the page's first line. */
  public readonly page: number;
  public readonly offset: number;

  public constructor(page: number, offset: number) {
    this.page = page;
    this.offset = offset;
  }
}
