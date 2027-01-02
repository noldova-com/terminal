/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalException } from "../exceptions/terminal.exception.ts";
import type { ITerminalDatabase } from "../interfaces/i-terminal-database.ts";
import { Resources } from "../resources.ts";

/** Why a saved text may go. The database knows these names too. */
export type RemovalReason = "Held" | "Cleared" | "Closed" | "Off" | "TooLong";

/**
 * The only place that removes saved text, always inside the write that gives the reason. The database refuses every other way, see `TerminalTables`: it lets go only of what
 * `removals` names at that moment.
 */
export class TextRemoval {
  /** Removes whole texts: somebody cleared or closed their terminal, or turned keeping off, or they are more than is kept. The log is emptied too once that is saved, or later where another reader prevents it. */
  public static remove(database: ITerminalDatabase, reason: Exclude<RemovalReason, "Held">, textIds: readonly string[]): number {
    let count: number = 0;
    for (const textId of textIds)
      TextRemoval.allow(database, reason, textId, null, true, () => {
        for (const table of ["lines", "screens"])
          count += Number(database.run(`DELETE FROM ${table} WHERE text_id = ?`, textId).changes);
      });
    if (textIds.length > 0)
      database.emptyLog();
    return count;
  }

  /** `write` puts the next screen in place of the saved one, which is in what the same write saves. */
  public static replace(database: ITerminalDatabase, textId: string, write: () => void): void {
    TextRemoval.allow(database, "Held", textId, 0, true, write);
  }

  /** The lines up to `lastLine` are more than is kept. */
  public static shorten(database: ITerminalDatabase, textId: string, lastLine: number): void {
    TextRemoval.allow(database, "TooLong", textId, lastLine, false, () => void database.run("DELETE FROM lines WHERE text_id = ? AND id <= ?", textId, lastLine));
  }

  /** `lastLine` is null for all lines. Only in a transaction, which takes the permission back when `action` fails. */
  private static allow(database: ITerminalDatabase, reason: RemovalReason, textId: string, lastLine: number | null, hasScreen: boolean, action: () => void): void {
    if (!database.isTransaction)
      throw new TerminalException(Resources.textRemovalWithoutTransaction);
    database.run("INSERT INTO removals (text_id, reason, last_line, has_screen) VALUES (?, ?, ?, ?)", textId, reason, lastLine, hasScreen ? 1 : 0);
    action();
    database.run("DELETE FROM removals WHERE text_id = ?", textId);
  }
}
