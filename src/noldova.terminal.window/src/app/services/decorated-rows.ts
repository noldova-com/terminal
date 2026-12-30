/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { Terminal } from "@xterm/xterm";

import type { IXtermCore } from "../interfaces/i-xterm-core.ts";

/** Changes decorations and draws only their rows again. xterm draws every row for each decoration that comes or goes, too slow for each key typed. */
export class DecoratedRows {
  /** @param change changes the decorations and returns their rows in the buffer, those before the change and those after it. */
  public static change(terminal: Terminal, change: () => readonly number[]): void {
    const { _renderService: drawing } = (terminal as unknown as { readonly _core: IXtermCore })._core;
    const drawAll: () => void = drawing._fullRefresh;
    drawing._fullRefresh = () => undefined;
    let rows: readonly number[];
    try {
      rows = change();
    } finally {
      drawing._fullRefresh = drawAll;
    }
    const top: number = terminal.buffer.active.viewportY;
    for (const row of new Set<number>(rows))
      if (row >= top && row < top + terminal.rows)
        terminal.refresh(row - top, row - top);
  }
}
