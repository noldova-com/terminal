/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import "@noldova/context.core";

import type { ChangedPath } from "./changed-path.ts";

export class SnapshotOmissions {
  public static readonly none: SnapshotOmissions = new SnapshotOmissions([], [], []);

  public readonly tooLargeChanges: readonly ChangedPath[];
  public readonly unreadablePaths: readonly string[];
  public readonly linkPaths: readonly string[];

  public constructor(tooLargeChanges: readonly ChangedPath[], unreadablePaths: readonly string[], linkPaths: readonly string[]) {
    this.tooLargeChanges = tooLargeChanges;
    this.unreadablePaths = unreadablePaths;
    this.linkPaths = linkPaths;
  }
}
