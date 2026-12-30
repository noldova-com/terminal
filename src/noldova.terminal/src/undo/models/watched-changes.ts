/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class WatchedChanges {
  public readonly paths: readonly string[];
  public readonly isComplete: boolean;

  public constructor(paths: readonly string[], isComplete: boolean) {
    this.paths = paths;
    this.isComplete = isComplete;
  }
}
