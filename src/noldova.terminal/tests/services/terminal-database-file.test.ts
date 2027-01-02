/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { TerminalSize } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it } from "vitest";

import type { ITerminalDatabase } from "../../src/interfaces/i-terminal-database.ts";
import { SavedTerminal } from "../../src/models/saved-terminal.ts";
import { LocalFiles } from "../../src/services/local-files.ts";
import { SavedTerminals } from "../../src/services/saved-terminals.ts";
import type { TerminalDatabase } from "../../src/services/terminal-database.ts";
import { TerminalDatabaseFile } from "../../src/services/terminal-database-file.ts";
import { MemoryModuleDatabase } from "../fixtures/memory-module-database.fixture.ts";

/** Every step from the one after `left` on fails, as where the app ends there. */
class CutOffFiles extends LocalFiles {
  public left: number;
  /** Runs right before the first step. */
  private onFirst: () => void;

  public constructor(left: number, onFirst: () => void = () => undefined) {
    super("linux");
    this.left = left;
    this.onFirst = onFirst;
  }

  public override copy(from: string, to: string): void {
    this.step();
    super.copy(from, to);
  }

  public override empty(file: string): void {
    this.step();
    super.empty(file);
  }

  public override remove(file: string): void {
    this.step();
    super.remove(file);
  }

  public override renameAsync(from: string, to: string): Promise<void> {
    this.step();
    return super.renameAsync(from, to);
  }

  private step(): void {
    this.onFirst();
    this.onFirst = () => undefined;
    if (this.left <= 0) {
      this.left = -1;
      throw new Error("cut off");
    }
    this.left--;
  }
}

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

  async function openAsync(files: LocalFiles = new LocalFiles(process.platform)): Promise<TerminalDatabase> {
    const database: TerminalDatabase = await new TerminalDatabaseFile(moduleFolder, module, files, log).openAsync();
    opened.push(database);
    return database;
  }

  function close(): void {
    for (const database of opened.splice(0))
      database.close();
  }

  const list = (database: Pick<ITerminalDatabase, "readAll" | "run">): readonly SavedTerminal[] => new SavedTerminals(database, log).list();
  const fileOf = (name: string): string => path.join(moduleFolder, "terminals", name);
  const logged = (): readonly string[] => log.callsOf("write").map(([t]) => String(t));
  const setAside = (): readonly string[] => readdirSync(path.join(moduleFolder, "terminals")).filter(t => t.startsWith("set-aside-"));

  it("takes over the terminals of the module's database once, in their order, and leaves that one as it is", async () => {
    const inModule = (): readonly unknown[] => module.readAll("SELECT * FROM terminals");
    const before: readonly unknown[] = inModule();
    const first: TerminalDatabase = await openAsync();
    assert.deepEqual(list(first), earlier);
    new SavedTerminals(first, log).forget("s2");
    close();

    const second: TerminalDatabase = await openAsync();

    assert.deepEqual(list(second), [earlier[1]]);
    assert.deepEqual([before.length, inModule()], [earlier.length, before]);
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
    assert.deepEqual(logged(), ["The terminals the last run left open are lost. Their database was copied into a folder beside it, and an empty one took its place. The database is damaged: file is not a database"]);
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

  it("never brings back the module's terminals for a damaged file, wherever replacing it is cut off, and then loses nothing of it", async () => {
    const damaged: string = "not a database".repeat(100);
    for (let allowed: number = 0, isDone: boolean = false; !isDone; allowed++) {
      await openAsync();
      close();
      writeFileSync(fileOf("terminals.sqlite"), damaged);
      for (const suffix of ["-wal", "-shm"])
        writeFileSync(fileOf(`terminals.sqlite${suffix}`), suffix);
      log = new FakeModuleLog();
      const files: CutOffFiles = new CutOffFiles(allowed);

      await openAsync(files);
      close();

      isDone = files.left >= 0;
      assert.equal(logged().length, 1);
      assert.equal(logged()[0]?.includes("took its place"), isDone, `${allowed}: ${logged()[0]}`);
      // Two starts more, as a person who sees an empty app does.
      for (let start: number = 0; start < 2; start++) {
        assert.deepEqual(list(await openAsync()), [], `${allowed} ${start}`);
        close();
      }
      // A start that finds it emptied already copies that too.
      const copies: readonly string[] = setAside().map(t => path.join(fileOf(t), "terminals.sqlite")).filter(t => existsSync(t)).map(t => readFileSync(t, "utf8"));
      assert.ok(copies.includes(damaged), String(allowed));
      assert.ok(copies.every(t => t === damaged || t === String.empty), String(allowed));
      // SQLite itself may have removed the side files as it opened the damaged one.
      rmSync(path.join(moduleFolder, "terminals"), { recursive: true });
    }
  });

  it("never opens a file again that was damaged only through SQLite's log beside it, wherever replacing it is cut off", async () => {
    for (let allowed: number = 0, isDone: boolean = false; !isDone; allowed++) {
      await openAsync();
      close();
      // The file alone has the terminals the person closed since. With its log it has no tables.
      const names: readonly string[] = ["terminals.sqlite", "terminals.sqlite-wal"];
      const database: DatabaseSync = new DatabaseSync(fileOf("terminals.sqlite"));
      database.enableDefensive(false);
      database.exec("PRAGMA writable_schema = ON; DELETE FROM sqlite_schema");
      const contents: readonly Buffer[] = names.map(t => readFileSync(fileOf(t)));
      database.close();
      const restore = (): void => {
        for (const [index, name] of names.entries())
          writeFileSync(fileOf(name), contents[index]!);
      };
      restore();
      // Opening it can have moved the log into the file, and then there is nothing to protect.
      const files: CutOffFiles = new CutOffFiles(allowed, restore);

      await openAsync(files);
      close();

      isDone = files.left >= 0;
      for (let start: number = 0; start < 2; start++) {
        assert.deepEqual(list(await openAsync()), [], `${allowed} ${start}`);
        close();
      }
      rmSync(path.join(moduleFolder, "terminals"), { recursive: true });
    }
  });

  it("still takes over the module's terminals when its first start is cut off, also beside files that SQLite left", async () => {
    for (let allowed: number = 0, isDone: boolean = false; !isDone; allowed++) {
      mkdirSync(path.join(moduleFolder, "terminals"));
      writeFileSync(fileOf("terminals.sqlite-wal"), "left");
      const files: CutOffFiles = new CutOffFiles(allowed);

      await openAsync(files);
      close();

      isDone = files.left >= 0;
      assert.deepEqual(list(await openAsync()), earlier, String(allowed));
      close();
      rmSync(path.join(moduleFolder, "terminals"), { recursive: true });
    }
  });

  it("changes nothing in this run when it can't tell whether the file or one beside it is there", async () => {
    const first: TerminalDatabase = await openAsync();
    new SavedTerminals(first, log).forget("s2");
    close();
    const unsure = (name: string): LocalFiles => new class extends LocalFiles {
      public override exists(file: string): boolean {
        if (path.basename(file) === name)
          throw new Error("EIO");
        return super.exists(file);
      }
    }(process.platform);

    const unusable: TerminalDatabase = await openAsync(unsure("terminals.sqlite"));
    assert.throws(() => list(unusable), /can't be used in this run/u);
    close();
    assert.deepEqual(list(await openAsync()), [earlier[1]]);
    close();

    writeFileSync(fileOf("terminals.sqlite"), "not a database".repeat(100));
    writeFileSync(fileOf("terminals.sqlite-journal"), "left");
    await openAsync(unsure("terminals.sqlite-wal"));
    assert.equal(readFileSync(fileOf("terminals.sqlite"), "utf8"), "not a database".repeat(100));
    assert.deepEqual(setAside(), []);
  });

  it("leaves a file alone that has tables of no version, or other tables than its version has", async () => {
    mkdirSync(path.join(moduleFolder, "terminals"));
    for (const [version, message] of [[0, "can't use version 0"], [1, "no such table: terminals"]] as const) {
      rmSync(fileOf("terminals.sqlite"), { force: true });
      const database: DatabaseSync = new DatabaseSync(fileOf("terminals.sqlite"));
      database.exec(`CREATE TABLE others (id TEXT); PRAGMA user_version = ${version}`);
      database.close();
      const before: Buffer = readFileSync(fileOf("terminals.sqlite"));

      const unusable: TerminalDatabase = await openAsync();

      assert.throws(() => list(unusable), /can't be used in this run/u);
      assert.match(logged().at(-1) ?? String.empty, new RegExp(message, "u"));
      assert.deepEqual(readFileSync(fileOf("terminals.sqlite")), before);
    }
    assert.deepEqual(setAside(), []);
  });

  it("replaces a file that says which version its tables have but has none", async () => {
    mkdirSync(path.join(moduleFolder, "terminals"));
    const database: DatabaseSync = new DatabaseSync(fileOf("terminals.sqlite"));
    database.exec("PRAGMA user_version = 1");
    database.close();

    assert.deepEqual(list(await openAsync()), []);

    assert.equal(setAside().length, 1);
  });

  it("leaves a file of a later version as it is and saves nothing in this run", async () => {
    await openAsync();
    close();
    const database: DatabaseSync = new DatabaseSync(fileOf("terminals.sqlite"));
    database.exec("PRAGMA user_version = 99");
    database.close();
    const before: Buffer = readFileSync(fileOf("terminals.sqlite"));

    const unusable: TerminalDatabase = await openAsync();

    assert.throws(() => list(unusable), /can't be used in this run/u);
    unusable.close();
    assert.deepEqual(readFileSync(fileOf("terminals.sqlite")), before);
    assert.deepEqual(setAside(), []);
    assert.deepEqual(logged(), ["The terminals' database can't be used, so no terminal is kept for the next run: This version of Noldova Terminal can't use version 99 of the database's tables."]);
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
