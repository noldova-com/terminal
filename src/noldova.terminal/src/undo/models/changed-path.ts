/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { PathChange } from "../enums/path-change.ts";
import type { IChangedPath } from "../interfaces/i-changed-path.ts";

export class ChangedPath implements IChangedPath {
  public readonly path: string;
  public readonly change: PathChange;
  public readonly from: string | null;

  public constructor(path: string, change: PathChange, from: string | null = null) {
    this.path = path;
    this.change = change;
    this.from = from;
  }
}
