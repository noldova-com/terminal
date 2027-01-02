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
  /** Whether a transaction is open. */
  readonly isTransaction: boolean;

  /**
   * Empties the write-ahead log, where deleted text still stands: once the open transaction is saved, or at once without one. What can't be done then is tried again after
   * the next transaction and when the file is opened.
   */
  emptyLog(): void;
}
