/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { Terminal } from "@xterm/xterm";

import type { IXtermCore } from "../interfaces/i-xterm-core.ts";

export class DecorationList {
  /**
   * Lets a terminal find every decoration it removes. xterm looks for it by its marker's line, in a list sorted by line; a marker that is gone has none, so the
   * decoration stays in the list out of order, and others are then not found when their row is drawn, such as a command's colors.
   */
  public static mend(terminal: Terminal): void {
    const list: IXtermCore["_decorationService"]["_decorations"] = (terminal as unknown as { readonly _core: IXtermCore })._core._decorationService._decorations;
    const remove: (decoration: unknown) => boolean = list.delete.bind(list);
    list.delete = decoration => {
      if (remove(decoration))
        return true;
      const index: number = list._array.indexOf(decoration);
      if (index < 0 || list._deletedIndices.includes(index))
        return false;
      if (list._deletedIndices.length === 0)
        list._flushDeletedTask.enqueue(() => list._flushDeleted());
      list._deletedIndices.push(index);
      return true;
    };
  }
}
