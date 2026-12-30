/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { BaselineEntry } from "./baseline-entry.ts";

export class SnapshotChange {
  public readonly path: string;
  public readonly before: BaselineEntry | null;
  public readonly after: BaselineEntry | null;

  public constructor(path: string, before: BaselineEntry | null, after: BaselineEntry | null) {
    this.path = path;
    this.before = before;
    this.after = after;
  }
}
