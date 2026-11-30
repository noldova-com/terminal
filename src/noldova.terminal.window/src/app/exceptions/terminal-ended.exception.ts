/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import { Resources } from "../../resources.ts";
import { TerminalWindowException } from "./terminal-window.exception.ts";

export class TerminalEndedException extends TerminalWindowException {
  public override readonly name: string = "TerminalEndedException";
  public readonly sessionId: string;

  public constructor(sessionId: string) {
    super(Resources.formatTerminalEnded(sessionId));

    this.sessionId = sessionId;
  }
}
