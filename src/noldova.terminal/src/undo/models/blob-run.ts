/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import "@noldova/context.core";

import type { SnapshotBlob } from "./snapshot-blob.ts";

export class BlobRun {
  public readonly start: number;
  public readonly blobs: SnapshotBlob[] = [];

  public constructor(start: number) {
    this.start = start;
  }
}
