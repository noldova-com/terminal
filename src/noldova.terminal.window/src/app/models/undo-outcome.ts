/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class UndoOutcome {
  public readonly text: string;
  public readonly paths: readonly string[];
  public readonly cutPaths: number;
  public readonly isUndone: boolean;
  /** Newer versions kept beside their files, inside the folder. */
  public readonly keptPaths: readonly string[];
  /** Undone files that still have something of the undo beside them. */
  public readonly unfinishedPaths: readonly string[];
  public readonly cutLeftPaths: number;

  public constructor(text: string, paths: readonly string[], cutPaths: number, isUndone: boolean, keptPaths: readonly string[] = [],
    unfinishedPaths: readonly string[] = [], cutLeftPaths: number = 0) {
    this.text = text;
    this.paths = [...paths];
    this.cutPaths = cutPaths;
    this.isUndone = isUndone;
    this.keptPaths = [...keptPaths];
    this.unfinishedPaths = [...unfinishedPaths];
    this.cutLeftPaths = cutLeftPaths;
  }
}
