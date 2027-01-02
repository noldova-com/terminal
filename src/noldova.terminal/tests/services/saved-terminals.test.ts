/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { TerminalSize } from "@noldova/terminal.protocol";
import { afterEach, describe, it } from "vitest";

import { SavedTerminal } from "../../src/models/saved-terminal.ts";
import { SavedTerminals } from "../../src/services/saved-terminals.ts";
import { MemoryModuleDatabase } from "../fixtures/memory-module-database.fixture.ts";
import { MemoryTerminalDatabase } from "../fixtures/memory-terminal-database.fixture.ts";

const databases: Disposable[] = [];

function databaseOf(): MemoryTerminalDatabase {
  const database: MemoryTerminalDatabase = new MemoryTerminalDatabase();
  databases.push(database);
  return database;
}

afterEach(() => {
  for (const database of databases.splice(0))
    database[Symbol.dispose]();
});

describe("SavedTerminals", () => {
  it("lists the terminals it keeps in the order they were first kept, each in its last folder", () => {
    const saved: SavedTerminals = new SavedTerminals(databaseOf(), new FakeModuleLog());
    saved.save(new SavedTerminal("s1", "bash", "/work", false));
    saved.save(new SavedTerminal("s2", "zsh", "/home/a", true));
    saved.save(new SavedTerminal("s3", "bash", "/tmp", false));

    saved.save(new SavedTerminal("s1", "pwsh", "/other", true));
    saved.moveTo("s2", "/home/a/src");
    saved.moveTo("gone", "/nowhere");
    saved.forget("s3");
    saved.forget("gone");

    assert.deepEqual(saved.list(), [new SavedTerminal("s1", "pwsh", "/other", true), new SavedTerminal("s2", "zsh", "/home/a/src", true)]);
  });

  it("keeps each terminal's owner, and forgets every terminal of an owner", () => {
    const saved: SavedTerminals = new SavedTerminals(databaseOf(), new FakeModuleLog());
    saved.save(new SavedTerminal("s1", "bash", "/work", false, "example.chat/42"));
    saved.save(new SavedTerminal("s2", "bash", "/work", false));
    saved.save(new SavedTerminal("s3", "bash", "/work", false, "example.chat/7"));
    saved.save(new SavedTerminal("s4", "bash", "/work", false, "example.chat/42"));
    saved.save(new SavedTerminal("s3", "bash", "/work", false, "example.chat/42"));

    assert.deepEqual(saved.list().map(t => t.owner), ["example.chat/42", null, "example.chat/42", "example.chat/42"]);
    saved.forgetOwner("example.chat/42");
    saved.forgetOwner("example.chat/9");

    assert.deepEqual(saved.list(), [new SavedTerminal("s2", "bash", "/work", false)]);
  });

  it("gives the terminals an earlier version kept no owner, a tab, no name, no size and no window", () => {
    const [create, ...later] = SavedTerminals.migrations;
    assert.ok(!Object.isUndefined(create));
    const database: MemoryModuleDatabase = new MemoryModuleDatabase([create]);
    databases.push(database);
    database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position) VALUES ('s1', 'bash', '/work', 0, 1)");

    for (const statement of later.flatMap(t => t.statements))
      database.run(statement);

    assert.deepEqual(SavedTerminals.migrations.map(t => t.id), ["create-terminals", "add-terminal-owner", "add-terminal-opens-tab", "add-terminal-name",
      "add-terminal-folder-reported", "add-terminal-size", "add-terminal-window-key"]);
    assert.deepEqual(database.readAll("SELECT owner, opens_tab, name, is_folder_reported, columns, rows, window_key FROM terminals").map(t => ({ ...t })),
      [{ owner: null, opens_tab: 1, name: null, is_folder_reported: 0, columns: null, rows: null, window_key: null }]);
  });

  it("keeps whether a folder was reported through a later save, and takes it away with a move that chose one", () => {
    const saved: SavedTerminals = new SavedTerminals(databaseOf(), new FakeModuleLog());
    saved.save(new SavedTerminal("s1", "cmd", "C:\\work", false));
    saved.save(new SavedTerminal("s2", "cmd", "C:\\work", false, null, true, null, true));
    saved.moveTo("s1", "C:\\other", true);
    saved.moveTo("s2", "C:\\other");
    saved.save(new SavedTerminal("s1", "cmd", "C:\\other", false, null, true, null, true));

    assert.deepEqual(saved.list().map(t => [t.sessionId, t.folder, t.isFolderReported]), [["s1", "C:\\other", true], ["s2", "C:\\other", false]]);
  });

  it("keeps each terminal's name through a later save, takes it away, and names no terminal it doesn't keep", () => {
    const saved: SavedTerminals = new SavedTerminals(databaseOf(), new FakeModuleLog());
    saved.save(new SavedTerminal("s1", "bash", "/work", false));
    saved.save(new SavedTerminal("s2", "bash", "/work", false));
    saved.rename("s1", "Server");
    saved.rename("s2", "Build");
    saved.rename("gone", "Logs");

    saved.save(new SavedTerminal("s1", "pwsh", "/other", false));
    saved.rename("s2", null);

    assert.deepEqual(saved.list().map(t => [t.sessionId, t.name]), [["s1", "Server"], ["s2", null]]);
  });

  it("keeps the window each terminal belongs to, moves it to another, and leaves it without one", () => {
    const saved: SavedTerminals = new SavedTerminals(databaseOf(), new FakeModuleLog());
    for (const sessionId of ["s1", "s2", "s3"])
      saved.save(new SavedTerminal(sessionId, "bash", "/work", false, null, true, null, false, null, "main"));

    saved.moveToWindow("s2", "window-2");
    saved.moveToWindow("s3", null);
    saved.moveToWindow("gone", "window-2");

    assert.deepEqual(saved.list().map(t => [t.sessionId, t.windowKey]), [["s1", "main"], ["s2", "window-2"], ["s3", null]]);
  });

  it("keeps whether a window opens each terminal's tab", () => {
    const saved: SavedTerminals = new SavedTerminals(databaseOf(), new FakeModuleLog());
    saved.save(new SavedTerminal("s1", "bash", "/work", false, "example.chat/42", false));
    saved.save(new SavedTerminal("s2", "bash", "/work", false, "example.chat/42"));
    saved.save(new SavedTerminal("s2", "bash", "/work", false, "example.chat/42", false));

    assert.deepEqual(saved.list().map(t => [t.sessionId, t.opensTab]), [["s1", false], ["s2", false]]);
  });

  it("puts a terminal kept after another was forgotten last", () => {
    const saved: SavedTerminals = new SavedTerminals(databaseOf(), new FakeModuleLog());
    saved.save(new SavedTerminal("s1", "bash", "/work", false));
    saved.save(new SavedTerminal("s2", "bash", "/work", false));
    saved.forget("s2");

    saved.save(new SavedTerminal("s3", "bash", "/work", false));

    assert.deepEqual(saved.list().map(t => t.sessionId), ["s1", "s3"]);
  });

  it.each([[0, 36], [173, 0], [100_000, 36], [173, 100_000], [80, null]])(
    "takes a size of %s by %s, which no terminal can have, as none, and keeps the other terminals' sizes", (columns, rows) => {
      const database: MemoryTerminalDatabase = databaseOf();
      const saved: SavedTerminals = new SavedTerminals(database, new FakeModuleLog());
      saved.save(new SavedTerminal("s1", "bash", "/work", false));
      saved.save(new SavedTerminal("s2", "bash", "/work", false));
      saved.resize("s2", new TerminalSize(173, 36));

      database.run("UPDATE terminals SET columns = ?, rows = ? WHERE session_id = 's1'", columns, rows);

      assert.deepEqual(saved.list().map(t => t.size), [null, new TerminalSize(173, 36)]);
    });

  it("keeps each terminal's last size through a later save", () => {
    const saved: SavedTerminals = new SavedTerminals(databaseOf(), new FakeModuleLog());
    saved.save(new SavedTerminal("s1", "bash", "/work", false));
    saved.save(new SavedTerminal("s2", "bash", "/work", false));

    saved.resize("s1", new TerminalSize(173, 36));
    saved.resize("gone", new TerminalSize(100, 30));
    saved.save(new SavedTerminal("s1", "zsh", "/work", false));

    assert.deepEqual(saved.list().map(t => t.size), [new TerminalSize(173, 36), null]);
  });

  it("logs each write it can't make instead of throwing it", () => {
    const database: MemoryTerminalDatabase = databaseOf();
    const log: FakeModuleLog = new FakeModuleLog();
    const saved: SavedTerminals = new SavedTerminals(database, log);
    database.run("DROP TABLE terminals");

    saved.save(new SavedTerminal("s1", "bash", "/work", false));
    saved.moveTo("s1", "/work/src");
    saved.rename("s1", "Server");
    saved.resize("s1", new TerminalSize(173, 36));
    saved.moveToWindow("s1", "main");
    saved.forget("s1");
    saved.forgetOwner("example.chat/42");

    assert.deepEqual(log.callsOf("write").map(t => t[0]), [
      "Terminal s1 could not be kept for the next run: no such table: terminals",
      "Terminal s1 could not be kept for the next run: no such table: terminals",
      "Terminal s1 could not be kept for the next run: no such table: terminals",
      "Terminal s1 could not be kept for the next run: no such table: terminals",
      "Terminal s1 could not be kept for the next run: no such table: terminals",
      "Terminal s1 could not be kept for the next run: no such table: terminals",
      "The terminals of example.chat/42 could not be forgotten for the next run: no such table: terminals"
    ]);
    assert.throws(() => saved.list(), /no such table: terminals/u);
  });

  it("logs what the database threw when it isn't an error", () => {
    const database: MemoryTerminalDatabase = databaseOf();
    const log: FakeModuleLog = new FakeModuleLog();
    database.onStep = () => {
      throw "The database is locked.";
    };

    new SavedTerminals(database, log).forget("s1");

    assert.deepEqual(log.callsOf("write").map(t => t[0]), ["Terminal s1 could not be kept for the next run: The database is locked."]);
  });

  it("gives up to where each terminal was cleared, and the shell it showed last", () => {
    const database: MemoryTerminalDatabase = databaseOf();
    const saved: SavedTerminals = new SavedTerminals(database, new FakeModuleLog());
    saved.save(new SavedTerminal("s1", "bash", "/work", false));
    saved.save(new SavedTerminal("s2", "bash", "/work", false));
    database.run("UPDATE terminals SET cleared_number = 3, cleared_count = 2, shown_shell = 'a' WHERE session_id = 's1'");

    assert.deepEqual(saved.list().map(({ clearedUpTo, shownShell }) => [clearedUpTo.number, clearedUpTo.count, shownShell]), [[3, 2, "a"], [0, 0, null]]);
  });
});
