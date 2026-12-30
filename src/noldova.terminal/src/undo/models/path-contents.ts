/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class PathContents {
  public readonly before: Buffer | null;
  public readonly after: Buffer | null;
  public readonly isTooLarge: boolean;

  public constructor(before: Buffer | null, after: Buffer | null, isTooLarge: boolean) {
    this.before = before;
    this.after = after;
    this.isTooLarge = isTooLarge;
  }
}
