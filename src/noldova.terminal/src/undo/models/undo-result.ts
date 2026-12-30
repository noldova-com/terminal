/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { UndoRefusal } from "../enums/undo-refusal.ts";
import type { IUndoResult } from "../interfaces/i-undo-result.ts";

export class UndoResult implements IUndoResult {
  public readonly undone: boolean;
  public readonly refusal: UndoRefusal | null;
  public readonly paths: readonly string[];
  public readonly keptPaths: readonly string[];
  public readonly unfinishedPaths: readonly string[];

  public constructor(undone: boolean, refusal: UndoRefusal | null, paths: readonly string[] = [], keptPaths: readonly string[] = [],
    unfinishedPaths: readonly string[] = []) {
    this.undone = undone;
    this.refusal = refusal;
    this.paths = paths;
    this.keptPaths = keptPaths;
    this.unfinishedPaths = unfinishedPaths;
  }
}
