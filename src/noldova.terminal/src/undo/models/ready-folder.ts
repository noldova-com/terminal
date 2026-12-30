/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import "@noldova/context.core";

import type { FolderBaseline } from "../services/folder-baseline.ts";
import type { FolderWatcher } from "../services/folder-watcher.ts";

export class ReadyFolder {
  public readonly watcher: FolderWatcher;
  public readonly baseline: FolderBaseline;

  public constructor(watcher: FolderWatcher, baseline: FolderBaseline) {
    this.watcher = watcher;
    this.baseline = baseline;
  }
}
