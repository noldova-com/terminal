/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const PathChange = {
  Created: "Created",
  Modified: "Modified",
  Deleted: "Deleted",
  Renamed: "Renamed"
} as const;

export type PathChange = (typeof PathChange)[keyof typeof PathChange];
