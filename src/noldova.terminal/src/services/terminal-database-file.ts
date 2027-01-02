/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import type { SQLOutputValue } from "node:sqlite";

import type { IModuleDatabase, IModuleLog } from "@noldova/desktop.runtime";

import { DatabaseDamagedException } from "../exceptions/database-damaged.exception.ts";
import { Resources } from "../resources.ts";
import { FailureText } from "./failure-text.ts";
import type { LocalFiles } from "./local-files.ts";
import { TerminalDatabase } from "./terminal-database.ts";

/** Opens the terminals' own database, and at its first start fills it with the terminals that earlier versions kept in the module's database. */
export class TerminalDatabaseFile {
  /** The files SQLite has beside a database. */
  private static readonly sideSuffixes: readonly string[] = ["-wal", "-shm", "-journal"];

  private readonly folder: string;
  private readonly file: string;
  private readonly newFile: string;
  private readonly module: Pick<IModuleDatabase, "readAll">;
  private readonly files: LocalFiles;
  private readonly log: IModuleLog;

  public constructor(moduleFolder: string, module: Pick<IModuleDatabase, "readAll">, files: LocalFiles, log: IModuleLog) {
    this.folder = path.join(moduleFolder, Resources.terminalDatabaseFolder);
    this.file = path.join(this.folder, Resources.terminalDatabaseFile);
    this.newFile = path.join(this.folder, Resources.terminalDatabaseNewFile);
    this.module = module;
    this.files = files;
    this.log = log;
  }

  /** Never rejects. While the file can't be used it stays as it is, and the database that is returned refuses every call. */
  public async openAsync(): Promise<TerminalDatabase> {
    try {
      mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      if (!this.files.exists(this.file))
        await this.makeAsync(this.module.readAll(Resources.terminalDatabaseRowsQuery));
      return await this.openOrReplaceAsync();
    }
    catch (error: unknown) {
      this.log.write(Resources.formatTerminalDatabaseUnusable(FailureText.read(error)));
      return new TerminalDatabase(null);
    }
  }

  private async openOrReplaceAsync(): Promise<TerminalDatabase> {
    try {
      return TerminalDatabase.open(this.file);
    }
    catch (error: unknown) {
      if (!(error instanceof DatabaseDamagedException))
        throw error;
      // The module's database has the terminals of long ago, which would open again.
      await this.makeAsync([]);
      this.log.write(Resources.formatTerminalDatabaseReplaced(error.message));
      return TerminalDatabase.open(this.file);
    }
  }

  /**
   * Makes a whole file under another name, and then gives it its own, in one step also where a damaged file has it. So at every moment there is either no file yet, the
   * damaged one or the new one, and a start that was cut off is done again in the same way. A damaged one is emptied once its copy is there: without the files beside it, it
   * might be readable again, in a state from long ago.
   */
  private async makeAsync(rows: readonly Readonly<Record<string, SQLOutputValue>>[]): Promise<void> {
    for (const suffix of [String.empty, ...TerminalDatabaseFile.sideSuffixes])
      this.files.remove(this.newFile + suffix);
    TerminalDatabase.create(this.newFile, rows);
    this.copyAside();
    if (this.files.exists(this.file))
      this.files.empty(this.file);
    // SQLite would take these for the new one's.
    for (const suffix of TerminalDatabaseFile.sideSuffixes)
      this.files.remove(this.file + suffix);
    await this.files.renameAsync(this.newFile, this.file);
  }

  /** Copies what is there into a folder of its own, also side files whose database is gone. */
  private copyAside(): void {
    const names: readonly string[] = [String.empty, ...TerminalDatabaseFile.sideSuffixes].map(t => Resources.terminalDatabaseFile + t).filter(t => this.files.exists(path.join(this.folder, t)));
    if (names.length === 0)
      return;
    const target: string = mkdtempSync(path.join(this.folder, Resources.terminalDatabaseSetAsidePrefix));
    try {
      for (const name of names)
        this.files.copy(path.join(this.folder, name), path.join(target, name));
    }
    catch (error: unknown) {
      // All of it is still where it was.
      rmSync(target, { recursive: true, force: true });
      throw error;
    }
  }
}
