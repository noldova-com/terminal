/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Resources } from "../resources.ts";
import { TerminalException } from "./terminal.exception.ts";

export class RecordingNotFoundException extends TerminalException {
  public readonly token: string;

  public constructor(token: string) {
    super(Resources.formatRecordingNotFound(token));

    this.token = token;
  }
}
