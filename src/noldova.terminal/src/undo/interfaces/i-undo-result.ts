/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { UndoRefusal } from "../enums/undo-refusal.ts";

export interface IUndoResult {
  readonly undone: boolean;
  readonly refusal: UndoRefusal | null;
  readonly paths: readonly string[];
  /** Newer versions that another program saved meanwhile, where they are now. */
  readonly keptPaths: readonly string[];
  /** The files that are undone, but have something of the undo beside them until the next start. */
  readonly unfinishedPaths: readonly string[];
}
