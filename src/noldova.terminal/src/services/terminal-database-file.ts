/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import type { SQLOutputValue } from "node:sqlite";

import type { IModuleDatabase, IModuleLog } from "@noldova/desktop.runtime";

import { DatabaseDamagedException } from "../exceptions/database-damaged.exception.ts";
import { Resources } from "../resources.ts";
import { FailureText } from "./failure-text.ts";
import type { FileRenamer } from "./file-renamer.ts";
import { TerminalDatabase } from "./terminal-database.ts";

/** Opens the terminals' own database, and at its first start fills it with the terminals that earlier versions kept in the module's database. */
export class TerminalDatabaseFile {
  /** SQLite's files beside the database come first, so that a database that lost them in a move that was cut off is still there to be moved. */
  private static readonly suffixes: readonly string[] = ["-wal", "-shm", "-journal", ""];

  private readonly folder: string;
  private readonly file: string;
  private readonly newFile: string;
  private readonly module: Pick<IModuleDatabase, "readAll">;
  private readonly renamer: FileRenamer;
  private readonly log: IModuleLog;

  public constructor(moduleFolder: string, module: Pick<IModuleDatabase, "readAll">, renamer: FileRenamer, log: IModuleLog) {
    this.folder = path.join(moduleFolder, Resources.terminalDatabaseFolder);
    this.file = path.join(this.folder, Resources.terminalDatabaseFile);
    this.newFile = path.join(this.folder, Resources.terminalDatabaseNewFile);
    this.module = module;
    this.renamer = renamer;
    this.log = log;
  }

  /** Never rejects. While the file can't be used it stays as it is, and the database that is returned refuses every call. */
  public async openAsync(): Promise<TerminalDatabase> {
    try {
      mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      if (!existsSync(this.file))
        await this.makeAsync(this.module.readAll(Resources.terminalDatabaseEarlierQuery));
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
      this.log.write(Resources.formatTerminalDatabaseSetAside(error.message));
      // The module's database has the terminals of long ago, which would open again.
      await this.makeAsync([]);
      return TerminalDatabase.open(this.file);
    }
  }

  /** The file gets its name only once it's whole, so one that was cut off is made again. */
  private async makeAsync(rows: readonly Readonly<Record<string, SQLOutputValue>>[]): Promise<void> {
    for (const suffix of TerminalDatabaseFile.suffixes)
      rmSync(this.newFile + suffix, { force: true });
    TerminalDatabase.create(this.newFile, rows);
    await this.setAsideAsync();
    await this.renamer.renameAsync(this.newFile, this.file);
  }

  /** Moves what is there into a folder of its own, also files that SQLite left beside a database that is gone: it would take them for the new one's. */
  private async setAsideAsync(): Promise<void> {
    const names: readonly string[] = TerminalDatabaseFile.suffixes.map(t => Resources.terminalDatabaseFile + t).filter(t => existsSync(path.join(this.folder, t)));
    if (names.length === 0)
      return;
    const target: string = mkdtempSync(path.join(this.folder, Resources.terminalDatabaseSetAsidePrefix));
    for (const name of names)
      await this.renamer.renameAsync(path.join(this.folder, name), path.join(target, name));
  }
}
