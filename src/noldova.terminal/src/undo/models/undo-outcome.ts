/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class UndoOutcome {
  public readonly isUndone: boolean;
  public readonly stalePaths: readonly string[];
  public readonly unwritablePaths: readonly string[];
  /** The files that couldn't get their name back yet; the next undo or the next start gives it. */
  public readonly unfinishedPaths: readonly string[];
  /** Newer versions that lost their name to a newer one still, under the names they have now. */
  public readonly keptPaths: readonly string[];

  public constructor(isUndone: boolean, stalePaths: readonly string[], unwritablePaths: readonly string[], unfinishedPaths: readonly string[] = [],
    keptPaths: readonly string[] = []) {
    this.isUndone = isUndone;
    this.stalePaths = stalePaths;
    this.unwritablePaths = unwritablePaths;
    this.unfinishedPaths = unfinishedPaths;
    this.keptPaths = keptPaths;
  }
}
