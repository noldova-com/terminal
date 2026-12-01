/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Resources } from "../../resources.ts";
import { TerminalWindowException } from "./terminal-window.exception.ts";

export class TerminalFolderRefusedException extends TerminalWindowException {
  public override readonly name: string = "TerminalFolderRefusedException";
  public readonly sessionId: string;
  public readonly folder: string;

  public constructor(sessionId: string, folder: string) {
    super(Resources.formatFolderRefused(sessionId, folder));

    this.sessionId = sessionId;
    this.folder = folder;
  }
}
