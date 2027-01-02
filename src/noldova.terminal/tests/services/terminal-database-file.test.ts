/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { TerminalSize } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it } from "vitest";

import type { ITerminalDatabase } from "../../src/interfaces/i-terminal-database.ts";
import { SavedTerminal } from "../../src/models/saved-terminal.ts";
import { FileRenamer } from "../../src/services/file-renamer.ts";
import { SavedTerminals } from "../../src/services/saved-terminals.ts";
import type { TerminalDatabase } from "../../src/services/terminal-database.ts";
import { TerminalDatabaseFile } from "../../src/services/terminal-database-file.ts";
import { MemoryModuleDatabase } from "../fixtures/memory-module-database.fixture.ts";

describe("TerminalDatabaseFile", () => {
  const earlier: readonly SavedTerminal[] = [
    new SavedTerminal("s2", "zsh", "/home/a", true, "example.chat/42", false, "Server", true, new TerminalSize(120, 40), "window-1"),
    new SavedTerminal("s1", "bash", "/work", false)
  ];
  let moduleFolder: string;
  let module: MemoryModuleDatabase;
  let log: FakeModuleLog;
  const opened: TerminalDatabase[] = [];

  beforeEach(() => {
    moduleFolder = mkdtempSync(path.join(tmpdir(), "terminal-database-"));
    module = new MemoryModuleDatabase(SavedTerminals.migrations);
    log = new FakeModuleLog();
    const kept: SavedTerminals = new SavedTerminals(module, log);
    for (const terminal of earlier)
      kept.save(terminal);
    kept.rename("s2", "Server");
    kept.resize("s2", new TerminalSize(120, 40));
    module.statements.length = 0;
  });

  afterEach(() => {
    close();
    module[Symbol.dispose]();
    rmSync(moduleFolder, { recursive: true });
  });

  async function openAsync(renamer: FileRenamer = new FileRenamer(process.platform)): Promise<TerminalDatabase> {
    const database: TerminalDatabase = await new TerminalDatabaseFile(moduleFolder, module, renamer, log).openAsync();
    opened.push(database);
    return database;
  }

  function close(): void {
    for (const database of opened.splice(0))
      database.close();
  }

  const list = (database: ITerminalDatabase): readonly SavedTerminal[] => new SavedTerminals(database, log).list();
  const fileOf = (name: string): string => path.join(moduleFolder, "terminals", name);
  const logged = (): readonly string[] => log.callsOf("write").map(([t]) => String(t));
  const setAside = (): readonly string[] => readdirSync(path.join(moduleFolder, "terminals")).filter(t => t.startsWith("set-aside-"));

  it("takes over the terminals of the module's database once, in their order, and leaves that one as it is", async () => {
    const first: TerminalDatabase = await openAsync();
    assert.deepEqual(list(first), earlier);
    new SavedTerminals(first, log).forget("s2");
    close();

    const second: TerminalDatabase = await openAsync();

    assert.deepEqual(list(second), [earlier[1]]);
    assert.deepEqual(list(module), earlier);
    assert.deepEqual(module.statements, []);
    assert.deepEqual(logged(), []);
  });

  it("has everything in the one file once it's closed", async () => {
    await openAsync();
    close();

    assert.deepEqual(readdirSync(path.join(moduleFolder, "terminals")), ["terminals.sqlite"]);
  });

  it("makes the file again when the start that made it was cut off", async () => {
    mkdirSync(path.join(moduleFolder, "terminals"));
    writeFileSync(fileOf("terminals.new.sqlite"), "half of a database");
    writeFileSync(fileOf("terminals.new.sqlite-journal"), "half of a journal");

    assert.deepEqual(list(await openAsync()), earlier);
    assert.equal(existsSync(fileOf("terminals.new.sqlite-journal")), false);
    assert.deepEqual(logged(), []);
  });

  it("saves nothing in this run when the module's database can't be read, and takes its terminals over in the next one", async () => {
    module.answer("readAll", () => {
      throw new Error("disk I/O error");
    });
    const database: TerminalDatabase = await openAsync();
    new SavedTerminals(database, log).save(new SavedTerminal("s3", "bash", "/work", false));

    assert.throws(() => list(database), /can't be used in this run/u);
    assert.equal(existsSync(fileOf("terminals.sqlite")), false);
    assert.deepEqual(logged(), [
      "The terminals' database can't be used, so no terminal is kept for the next run: disk I/O error",
      "Terminal s3 could not be kept for the next run: The terminals' database can't be used in this run."
    ]);

    module[Symbol.dispose]();
    module = new MemoryModuleDatabase(SavedTerminals.migrations);
    new SavedTerminals(module, log).save(earlier[1]!);
    assert.deepEqual(list(await openAsync()), [earlier[1]]);
  });

  it("sets a file aside that is no database, and opens a new one without the module's terminals", async () => {
    await openAsync();
    close();
    writeFileSync(fileOf("terminals.sqlite"), "not a database".repeat(100));

    const database: TerminalDatabase = await openAsync();

    assert.deepEqual(list(database), []);
    const [folder, ...others]: readonly string[] = setAside();
    assert.ok(!Object.isUndefined(folder));
    assert.deepEqual(others, []);
    assert.equal(readFileSync(path.join(fileOf(folder), "terminals.sqlite"), "utf8"), "not a database".repeat(100));
    assert.deepEqual(logged(), ["The terminals the last run left open are lost, and their database is set aside. The database is damaged: file is not a database"]);
  });

  it("sets a file aside that has no tables, or whose check finds damage inside it", async () => {
    mkdirSync(path.join(moduleFolder, "terminals"));
    writeFileSync(fileOf("terminals.sqlite"), String.empty);
    assert.deepEqual(list(await openAsync()), []);
    close();
    const content: Buffer = readFileSync(fileOf("terminals.sqlite"));
    // The third page is the table's index.
    content.fill("A", 4_096 * 2, 4_096 * 3);
    writeFileSync(fileOf("terminals.sqlite"), content);

    assert.deepEqual(list(await openAsync()), []);

    assert.equal(setAside().length, 2);
    assert.match(logged()[0] ?? String.empty, /is damaged: it has no tables$/u);
    assert.match(logged()[1] ?? String.empty, /is damaged: .*page 3/su);
  });

  it("doesn't take files that SQLite left beside a database that is gone for the new one's", async () => {
    mkdirSync(path.join(moduleFolder, "terminals"));
    writeFileSync(fileOf("terminals.sqlite-wal"), "left");

    assert.deepEqual(list(await openAsync()), earlier);

    const [folder = String.empty]: readonly string[] = setAside();
    assert.deepEqual(readdirSync(fileOf(folder)), ["terminals.sqlite-wal"]);
  });

  it("finds the damaged file again when setting it aside is cut off", async () => {
    await openAsync();
    close();
    writeFileSync(fileOf("terminals.sqlite"), "not a database".repeat(100));
    await openAsync(new FileRenamer("linux", (from, to) => {
      if (path.basename(from) === "terminals.sqlite")
        throw new Error("EPERM");
      renameSync(from, to);
    }));
    assert.equal(existsSync(fileOf("terminals.sqlite")), true);

    assert.deepEqual(list(await openAsync()), []);
    assert.equal(setAside().length, 2);
  });

  it("leaves a file of a later version as it is and saves nothing in this run", async () => {
    await openAsync();
    close();
    const database: DatabaseSync = new DatabaseSync(fileOf("terminals.sqlite"));
    database.exec("PRAGMA user_version = 2");
    database.close();
    const before: Buffer = readFileSync(fileOf("terminals.sqlite"));

    const unusable: TerminalDatabase = await openAsync();

    assert.throws(() => list(unusable), /can't be used in this run/u);
    unusable.close();
    assert.deepEqual(readFileSync(fileOf("terminals.sqlite")), before);
    assert.deepEqual(setAside(), []);
    assert.deepEqual(logged(), ["The terminals' database can't be used, so no terminal is kept for the next run: A later version of Noldova Terminal wrote the database, with version 2 of its tables."]);
  });

  it("leaves a file alone that another program holds", async () => {
    await openAsync();
    close();
    const other: DatabaseSync = new DatabaseSync(fileOf("terminals.sqlite"));
    try {
      other.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; UPDATE terminals SET name = 'held'");

      const unusable: TerminalDatabase = await openAsync();

      assert.throws(() => list(unusable), /can't be used in this run/u);
      assert.deepEqual(setAside(), []);
    }
    finally {
      other.close();
    }
    assert.deepEqual(list(await openAsync()).map(t => t.sessionId), ["s2", "s1"]);
  });
});
