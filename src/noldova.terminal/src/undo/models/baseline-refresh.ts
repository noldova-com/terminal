/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ChangedPath } from "./changed-path.ts";
import type { SnapshotChange } from "./snapshot-change.ts";

export class BaselineRefresh {
  public readonly changes: SnapshotChange[];
  public readonly skippedPaths: string[];
  public readonly tooLargeChanges: ChangedPath[] = [];
  public readonly unreadablePaths: string[] = [];
  public readonly linkPaths: string[] = [];
  /** The files whose content or times were taken from the disk. */
  public readonly readPaths: string[] = [];
  public readonly isRulesChanged: boolean;

  public constructor(skippedPaths: string[], isRulesChanged: boolean) {
    this.changes = [];
    this.skippedPaths = skippedPaths;
    this.isRulesChanged = isRulesChanged;
  }
}
