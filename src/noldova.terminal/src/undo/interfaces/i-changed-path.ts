/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { PathChange } from "../enums/path-change.ts";

export interface IChangedPath {
  readonly path: string;
  readonly change: PathChange;
  readonly from: string | null;
}
