/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalLinePage } from "@noldova/terminal.protocol";
import type { IMarker } from "@xterm/xterm";

/** A stored page as the terminal shows it, also once some of its lines aren't stored any more. */
export class DrawnPage {
  public readonly page: TerminalLinePage;
  /** Its first row. */
  public readonly marker: IMarker;

  public constructor(page: TerminalLinePage, marker: IMarker) {
    this.page = page;
    this.marker = marker;
  }
}
