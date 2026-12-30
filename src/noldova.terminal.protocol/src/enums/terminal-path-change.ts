/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const TerminalPathChange = {
  Created: "Created",
  Modified: "Modified",
  Deleted: "Deleted"
} as const;

export type TerminalPathChange = (typeof TerminalPathChange)[keyof typeof TerminalPathChange];
