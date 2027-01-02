/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IModuleDatabase } from "@noldova/desktop.runtime";

/** The terminals' database, used as a module's database is. Every call throws while the file can't be used. */
export type ITerminalDatabase = Pick<IModuleDatabase, "readAll" | "run">;
