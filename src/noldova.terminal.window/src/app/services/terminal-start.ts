/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class TerminalStart {
  private static asked: number = 0;

  public static get opensAsDocuments(): boolean {
    return TerminalStart.asked > 0;
  }

  public static openAsDocuments(): () => void {
    TerminalStart.asked++;
    let removed: boolean = false;
    return () => {
      if (removed)
        return;
      removed = true;
      TerminalStart.asked--;
    };
  }
}
