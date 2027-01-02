/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IModuleDatabase } from "@noldova/desktop.runtime";

/** The database file of the terminals, used as a module's database is. Every call throws while the file can't be used. */
export interface ITerminalDatabase extends Pick<IModuleDatabase, "read" | "readAll" | "run" | "transaction"> {
  /** Empties the write-ahead log, where deleted text still stands. What can't be done now is tried again after the next transaction and when the file is opened. */
  emptyLog(): void;
}
