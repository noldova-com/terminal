/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ExceptionOptions } from "@noldova/context.exceptions";

import { Resources } from "../resources.ts";
import { TerminalException } from "./terminal.exception.ts";

export class DatabaseDamagedException extends TerminalException {
  public constructor(reason: string, cause?: unknown) {
    super(Resources.formatDatabaseDamaged(reason), new ExceptionOptions(cause));
  }
}
