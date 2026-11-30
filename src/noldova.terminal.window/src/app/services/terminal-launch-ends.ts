/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { TerminalEndedBy } from "../enums/terminal-ended-by.ts";
import { TerminalEnd } from "../models/terminal-end.ts";

export class TerminalLaunchEnds {
  private static readonly pending: Set<(end: TerminalEnd) => void> = new Set<(end: TerminalEnd) => void>();

  public static add(finish: (end: TerminalEnd) => void): void {
    TerminalLaunchEnds.pending.add(finish);
  }

  public static remove(finish: (end: TerminalEnd) => void): void {
    TerminalLaunchEnds.pending.delete(finish);
  }

  public static detachAll(): void {
    for (const finish of [...TerminalLaunchEnds.pending])
      finish(new TerminalEnd(TerminalEndedBy.Detach, null));
  }
}
