/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalShellKind } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { TerminalWindowException } from "./terminal-window.exception.ts";

export class TerminalFolderNotFollowedException extends TerminalWindowException {
  public override readonly name: string = "TerminalFolderNotFollowedException";
  public readonly sessionId: string;
  public readonly shellKind: TerminalShellKind;

  public constructor(sessionId: string, shellKind: TerminalShellKind) {
    super(Resources.formatFolderNotFollowed(sessionId, shellKind));

    this.sessionId = sessionId;
    this.shellKind = shellKind;
  }
}
