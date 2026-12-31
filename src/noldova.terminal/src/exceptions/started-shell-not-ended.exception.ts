/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Resources } from "../resources.ts";
import { TerminalException } from "./terminal.exception.ts";

export class StartedShellNotEndedException extends TerminalException {
  public constructor(pid: number | null, isForced: boolean) {
    super(Resources.formatStartedShellNotEnded(pid, isForced));
  }
}
