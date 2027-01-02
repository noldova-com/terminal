/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Resources } from "../resources.ts";

/** The tables of the terminals' own database. */
export class TerminalTables {
  private static readonly refuse: string = "BEGIN SELECT RAISE(ROLLBACK, 'saved text may not be removed here'); END";
  private static readonly mayGo: string = "SELECT 1 FROM removals WHERE text_id = OLD.text_id";
  /** The shell is the last one that names a text with something in it. */
  private static readonly leavesText: string = "NOT EXISTS (SELECT 1 FROM shells WHERE text_id = OLD.text_id AND id <> OLD.id) AND " +
    "(EXISTS (SELECT 1 FROM screens WHERE text_id = OLD.text_id) OR EXISTS (SELECT 1 FROM lines WHERE text_id = OLD.text_id))";

  /** The number of the line that was written last, also when it's gone. */
  public static readonly newestLine: string = "(SELECT COALESCE(MAX(seq), 0) FROM sqlite_sequence WHERE name = 'lines')";

  /**
   * `lines` has the text that left a shell's screen, in rows that never change, and `screens` the screen with the newest lines. A text belongs
   * to the shell that names it. `marks` names the settings that were in force when a text was kept, and when a shell started; a shell without them started while that wasn't
   * sure. `revision` counts the saves of a screen, and `after_line` is the newest line of all texts as it was saved: no number of a line is ever used again.
   *
   * `position` is a shell's number and `clear_count` how often a program cleared the terminal in it. Together they are the place of its text, and `cleared_number` with
   * `cleared_count` the one up to which the terminal was cleared: see `ClearPlace`.
   *
   * No statement removes or replaces saved text unless `removals` names it at that moment, which only `TextRemoval` does: its lines up to `last_line`, or all of them where
   * that is null, and its screen with `has_screen`. Whatever else tries takes its whole transaction back. A text goes before the last shell that names it.
   */
  private static readonly shells: readonly string[] = [
    "ALTER TABLE terminals ADD COLUMN cleared_number INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE terminals ADD COLUMN cleared_count INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE terminals ADD COLUMN shown_shell TEXT",
    "CREATE TABLE shells (id TEXT PRIMARY KEY, terminal_id TEXT NOT NULL, host_id TEXT, host_key TEXT NOT NULL, nonce TEXT, cleared TEXT, clear_count INTEGER NOT NULL, " +
    "text_id TEXT NOT NULL, state TEXT NOT NULL, is_closed INTEGER NOT NULL DEFAULT 0, run TEXT, missed_run TEXT, position INTEGER NOT NULL, " +
    "is_remote INTEGER NOT NULL DEFAULT 0, marks TEXT) STRICT",
    "CREATE UNIQUE INDEX living_shells ON shells (host_id, host_key) WHERE state = 'Living' AND host_id IS NOT NULL",
    "CREATE INDEX shell_texts ON shells (text_id)",
    "CREATE TABLE lines (id INTEGER PRIMARY KEY AUTOINCREMENT, text_id TEXT NOT NULL, bytes INTEGER NOT NULL, records TEXT NOT NULL) STRICT",
    "CREATE INDEX line_texts ON lines (text_id, bytes)",
    "CREATE TABLE screens (text_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, saved_at INTEGER NOT NULL, is_closed INTEGER NOT NULL, is_running INTEGER NOT NULL, running TEXT, records TEXT NOT NULL, marks TEXT, seen TEXT, after_line INTEGER NOT NULL DEFAULT 0) STRICT",
    "CREATE TABLE removals (text_id TEXT PRIMARY KEY, reason TEXT NOT NULL CHECK (reason IN ('Held', 'Cleared', 'Closed', 'Off', 'TooLong')), last_line INTEGER, has_screen INTEGER NOT NULL) STRICT",
    `CREATE TRIGGER removed_line BEFORE DELETE ON lines WHEN NOT EXISTS (${TerminalTables.mayGo} AND (last_line IS NULL OR last_line >= OLD.id)) ${TerminalTables.refuse}`,
    `CREATE TRIGGER changed_line BEFORE UPDATE ON lines ${TerminalTables.refuse}`,
    // `INSERT OR REPLACE` would take the row that is there without a word.
    `CREATE TRIGGER replaced_line BEFORE INSERT ON lines WHEN EXISTS (SELECT 1 FROM lines WHERE id = NEW.id) ${TerminalTables.refuse}`,
    `CREATE TRIGGER removed_screen BEFORE DELETE ON screens WHEN NOT EXISTS (${TerminalTables.mayGo} AND has_screen = 1) ${TerminalTables.refuse}`,
    `CREATE TRIGGER changed_screen BEFORE UPDATE ON screens WHEN NOT EXISTS (${TerminalTables.mayGo} AND has_screen = 1) ${TerminalTables.refuse}`,
    `CREATE TRIGGER replaced_screen BEFORE INSERT ON screens WHEN EXISTS (SELECT 1 FROM screens WHERE text_id = NEW.text_id) ${TerminalTables.refuse}`,
    `CREATE TRIGGER removed_shell BEFORE DELETE ON shells WHEN ${TerminalTables.leavesText} ${TerminalTables.refuse}`,
    `CREATE TRIGGER renewed_text BEFORE UPDATE OF text_id ON shells WHEN OLD.text_id <> NEW.text_id AND ${TerminalTables.leavesText} ${TerminalTables.refuse}`
  ];

  /** What makes each version of the tables out of the one before. A file remembers its version, so a new one goes to the end, and the ones here never change. */
  public static readonly steps: readonly (readonly string[])[] = [[Resources.terminalDatabaseCreateTerminalsStatement], TerminalTables.shells];
}
