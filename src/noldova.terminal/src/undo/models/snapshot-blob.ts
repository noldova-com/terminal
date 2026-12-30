/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

/** A content undo keeps: a part of its pack, or a file of its own. */
export class SnapshotBlob {
  public readonly length: number;
  public readonly file: string | null;
  private at: number;

  public constructor(offset: number, length: number, file: string | null = null) {
    this.at = offset;
    this.length = length;
    this.file = file;
  }

  public get offset(): number {
    return this.at;
  }

  public relocate(offset: number): void {
    this.at = offset;
  }
}
