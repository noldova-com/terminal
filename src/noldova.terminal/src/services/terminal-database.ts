/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { DatabaseSync, type SQLInputValue, type SQLOutputValue, type StatementResultingChanges } from "node:sqlite";

import { DatabaseDamagedException } from "../exceptions/database-damaged.exception.ts";
import { DatabaseUnsupportedException } from "../exceptions/database-unsupported.exception.ts";
import { TerminalException } from "../exceptions/terminal.exception.ts";
import type { ITerminalDatabase } from "../interfaces/i-terminal-database.ts";
import { Resources } from "../resources.ts";

/** The only connection to the terminals' own database file. Every call ends before it returns. */
export class TerminalDatabase implements ITerminalDatabase {
  private static readonly version: number = 1;
  /** SQLite's codes for a file that is damaged or isn't a database. */
  private static readonly damageCodes: ReadonlySet<number> = new Set<number>([11, 26]);
  private static readonly busyMilliseconds: number = 250;

  private connection: DatabaseSync | null;

  /** Null stands for a file that can't be used in this run. */
  public constructor(connection: DatabaseSync | null) {
    this.connection = connection;
  }

  /** Writes a new file with these rows in one transaction, and closes it. All of it stands in that one file then, so it can be renamed. */
  public static create(file: string, rows: readonly Readonly<Record<string, SQLOutputValue>>[]): void {
    const connection: DatabaseSync = TerminalDatabase.connect(file);
    try {
      connection.exec("BEGIN");
      connection.exec(Resources.terminalDatabaseCreateTerminalsStatement);
      for (const row of rows)
        connection.prepare(Resources.terminalDatabaseAddTerminalStatement).run(...Resources.terminalDatabaseColumns.map(t => row[t] ?? null));
      connection.exec(`PRAGMA user_version = ${TerminalDatabase.version}`);
      connection.exec("COMMIT");
      // The file remembers this, and changing it needs the file for itself, which is sure only before it has its name.
      connection.exec("PRAGMA journal_mode = WAL");
    }
    finally {
      connection.close();
    }
  }

  /** Opens the file that is there. Throws {@link DatabaseDamagedException} only for one that surely can't be read or is empty, not for one that another program holds or that has other tables. */
  public static open(file: string): TerminalDatabase {
    let connection: DatabaseSync | null = null;
    try {
      connection = TerminalDatabase.connect(file);
      const version: number = Number(connection.prepare("PRAGMA user_version").get()?.["user_version"]);
      if (version > TerminalDatabase.version)
        throw new DatabaseUnsupportedException(version);
      if (Number(connection.prepare(Resources.databaseTableCountQuery).get()?.[Resources.databaseTableCountColumn]) === 0)
        throw new DatabaseDamagedException(Resources.databaseWithoutTables);
      if (version === 0)
        throw new DatabaseUnsupportedException(version);
      const found: string = String(connection.prepare("PRAGMA quick_check(1)").get()?.["quick_check"]);
      if (found !== Resources.databaseCheckPassed)
        throw new DatabaseDamagedException(found);
      // Throws when it has other tables than it says.
      connection.prepare(Resources.terminalDatabaseRowsQuery);
      return new TerminalDatabase(connection);
    }
    catch (error: unknown) {
      connection?.close();
      throw TerminalDatabase.isDamage(error) ? new DatabaseDamagedException(error.message, error) : error;
    }
  }

  private static connect(file: string): DatabaseSync {
    const connection: DatabaseSync = new DatabaseSync(file, { timeout: TerminalDatabase.busyMilliseconds });
    try {
      // A write has reached the disk when it returns.
      connection.exec("PRAGMA synchronous = FULL; PRAGMA fullfsync = ON");
      return connection;
    }
    catch (error: unknown) {
      connection.close();
      throw error;
    }
  }

  private static isDamage(error: unknown): error is Error {
    // The low byte holds the kind of an extended code.
    return error instanceof Error && "errcode" in error && TerminalDatabase.damageCodes.has(Number(error.errcode) & 0xff);
  }

  public readAll(statement: string, ...values: SQLInputValue[]): Record<string, SQLOutputValue>[] {
    return this.requireOpen().prepare(statement).all(...values);
  }

  public run(statement: string, ...values: SQLInputValue[]): StatementResultingChanges {
    return this.requireOpen().prepare(statement).run(...values);
  }

  public close(): void {
    this.connection?.close();
    this.connection = null;
  }

  private requireOpen(): DatabaseSync {
    if (Object.isNull(this.connection))
      throw new TerminalException(Resources.databaseNotUsable);
    return this.connection;
  }
}
