/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class SnapshotSpace {
  public readonly maximumBytes: number;
  private taken: number = 0;

  public constructor(maximumBytes: number) {
    this.maximumBytes = maximumBytes;
  }

  public get used(): number {
    return this.taken;
  }

  public tryTake(bytes: number): boolean {
    if (this.taken + bytes > this.maximumBytes)
      return false;
    this.taken += bytes;
    return true;
  }

  public give(bytes: number): void {
    this.taken -= bytes;
  }
}
