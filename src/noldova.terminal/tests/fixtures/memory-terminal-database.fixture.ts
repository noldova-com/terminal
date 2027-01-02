/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { DatabaseSync, type SQLInputValue, type SQLOutputValue, type StatementResultingChanges } from "node:sqlite";

import type { ITerminalDatabase } from "../../src/interfaces/i-terminal-database.ts";
import { TerminalDatabase } from "../../src/services/terminal-database.ts";

/** The terminals' own database in memory. `onStep` runs before each statement and before each commit, and can let it fail. */
export class MemoryTerminalDatabase implements ITerminalDatabase, Disposable {
  public onStep: (statement: string) => void;
  /** How often the log was to be emptied. */
  public emptied: number = 0;
  private readonly database: TerminalDatabase;

  public constructor(onStep: (statement: string) => void = () => undefined) {
    this.onStep = onStep;
    const connection: DatabaseSync = new DatabaseSync(":memory:");
    connection.exec("PRAGMA recursive_triggers = ON");
    TerminalDatabase.makeTables(connection, 0);
    this.database = new TerminalDatabase(connection);
  }

  public read(statement: string, ...values: SQLInputValue[]): Record<string, SQLOutputValue> | undefined {
    this.onStep(statement);
    return this.database.read(statement, ...values);
  }

  public readAll(statement: string, ...values: SQLInputValue[]): Record<string, SQLOutputValue>[] {
    this.onStep(statement);
    return this.database.readAll(statement, ...values);
  }

  public run(statement: string, ...values: SQLInputValue[]): StatementResultingChanges {
    this.onStep(statement);
    return this.database.run(statement, ...values);
  }

  public transaction<T>(action: () => T & ([T] extends [PromiseLike<unknown>] ? never : unknown)): T {
    return this.database.transaction<unknown>(() => {
      const result: T = action();
      this.onStep("COMMIT");
      return result;
    }) as T;
  }

  public emptyLog(): void {
    this.emptied++;
    this.database.emptyLog();
  }

  public [Symbol.dispose](): void {
    this.database.close();
  }
}
