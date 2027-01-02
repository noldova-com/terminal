/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { DatabaseSync, type SQLInputValue, type SQLOutputValue, type StatementResultingChanges, type StatementSync } from "node:sqlite";

import { DatabaseDamagedException } from "../exceptions/database-damaged.exception.ts";
import { DatabaseUnsupportedException } from "../exceptions/database-unsupported.exception.ts";
import { TerminalException } from "../exceptions/terminal.exception.ts";
import type { ITerminalDatabase } from "../interfaces/i-terminal-database.ts";
import { Resources } from "../resources.ts";
import { TerminalTables } from "./terminal-tables.ts";

/** The only connection to the terminals' own database file. Every call ends before it returns. Text that is removed is overwritten in the file. */
export class TerminalDatabase implements ITerminalDatabase {
  /** SQLite's codes for a file that is damaged or isn't a database. */
  private static readonly damageCodes: ReadonlySet<number> = new Set<number>([11, 26]);
  private static readonly busyMilliseconds: number = 250;

  private connection: DatabaseSync | null;
  private readonly statements: Map<string, StatementSync> = new Map<string, StatementSync>();
  private hasLog: boolean = false;

  /** Null stands for a file that can't be used in this run. */
  public constructor(connection: DatabaseSync | null) {
    this.connection = connection;
  }

  /** Writes a new file with these rows in one transaction, and closes it. All of it stands in that one file then, so it can be renamed. */
  public static create(file: string, rows: readonly Readonly<Record<string, SQLOutputValue>>[]): void {
    const connection: DatabaseSync = TerminalDatabase.connect(file);
    try {
      connection.exec("BEGIN");
      TerminalDatabase.makeTables(connection, 0);
      for (const row of rows)
        connection.prepare(Resources.terminalDatabaseAddTerminalStatement).run(...Resources.terminalDatabaseColumns.map(t => row[t] ?? null));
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
      if (version > TerminalTables.steps.length)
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
      const database: TerminalDatabase = new TerminalDatabase(connection);
      if (version < TerminalTables.steps.length)
        database.transaction(() => TerminalDatabase.makeTables(database.requireOpen(), version));
      database.emptyLog();
      return database;
    }
    catch (error: unknown) {
      connection?.close();
      throw TerminalDatabase.isDamage(error) ? new DatabaseDamagedException(error.message, error) : error;
    }
  }

  /** Brings the tables of `version` to this version's, 0 being none. Runs inside a transaction. */
  public static makeTables(connection: DatabaseSync, version: number): void {
    for (const statement of TerminalTables.steps.slice(version).flat())
      connection.exec(statement);
    connection.exec(`PRAGMA user_version = ${TerminalTables.steps.length}`);
  }

  private static connect(file: string): DatabaseSync {
    const connection: DatabaseSync = new DatabaseSync(file, { timeout: TerminalDatabase.busyMilliseconds });
    try {
      // A write has reached the disk when it returns.
      connection.exec("PRAGMA synchronous = FULL; PRAGMA fullfsync = ON");
      // The triggers see a row that `REPLACE` takes too.
      connection.exec("PRAGMA secure_delete = ON; PRAGMA recursive_triggers = ON");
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

  public read(statement: string, ...values: SQLInputValue[]): Record<string, SQLOutputValue> | undefined {
    return this.prepare(statement).get(...values);
  }

  public readAll(statement: string, ...values: SQLInputValue[]): Record<string, SQLOutputValue>[] {
    return this.prepare(statement).all(...values);
  }

  public run(statement: string, ...values: SQLInputValue[]): StatementResultingChanges {
    return this.prepare(statement).run(...values);
  }

  public get isTransaction(): boolean {
    return this.requireOpen().isTransaction;
  }

  /** Everything `action` writes, or nothing. */
  public transaction<T>(action: () => T & ([T] extends [PromiseLike<unknown>] ? never : unknown)): T {
    const connection: DatabaseSync = this.requireOpen();
    connection.exec("BEGIN IMMEDIATE");
    let result: T;
    try {
      result = action();
      connection.exec("COMMIT");
    }
    catch (error: unknown) {
      // A full disk can have ended it already.
      if (connection.isTransaction)
        connection.exec("ROLLBACK");
      throw error;
    }
    if (this.hasLog)
      this.emptyLog();
    return result;
  }

  public emptyLog(): void {
    this.hasLog = true;
    try {
      this.hasLog = this.isTransaction || Number(this.read("PRAGMA wal_checkpoint(TRUNCATE)")?.["busy"]) !== 0;
    }
    catch {
      // Tried again after the next transaction.
    }
  }

  public close(): void {
    const { connection } = this;
    this.connection = null;
    this.statements.clear();
    connection?.close();
  }

  private prepare(statement: string): StatementSync {
    const connection: DatabaseSync = this.requireOpen();
    let prepared: StatementSync | undefined = this.statements.get(statement);
    if (Object.isUndefined(prepared)) {
      prepared = connection.prepare(statement);
      this.statements.set(statement, prepared);
    }
    return prepared;
  }

  private requireOpen(): DatabaseSync {
    if (Object.isNull(this.connection))
      throw new TerminalException(Resources.databaseNotUsable);
    return this.connection;
  }
}
