/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, it } from "vitest";

import { TerminalDatabase } from "../../src/services/terminal-database.ts";
import { TerminalTables } from "../../src/services/terminal-tables.ts";

describe("TerminalDatabase", () => {
  const word: string = "a word nobody else has";
  let folder: string;
  let file: string;

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "terminal-own-database-"));
    file = path.join(folder, "terminals.sqlite");
  });

  afterEach(() => rmSync(folder, { recursive: true }));

  const hasWord = (): boolean => readdirSync(folder).some(t => readFileSync(path.join(folder, t)).includes(word));

  it("brings the tables of the first version to the newest ones, and keeps the terminals", () => {
    const first: DatabaseSync = new DatabaseSync(file);
    for (const statement of TerminalTables.steps[0]!)
      first.exec(statement);
    first.exec("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position) VALUES ('s1', 'zsh', '/work', 0, 1); PRAGMA user_version = 1");
    first.close();

    const database: TerminalDatabase = TerminalDatabase.open(file);
    const row = database.read("SELECT session_id, cleared_number, cleared_count, shown_shell FROM terminals");
    const upgraded: readonly unknown[] = database.readAll("SELECT type, name, sql FROM sqlite_schema ORDER BY name");
    database.close();
    rmSync(file);
    TerminalDatabase.create(file, []);
    const made: TerminalDatabase = TerminalDatabase.open(file);

    assert.deepEqual({ ...row }, { session_id: "s1", cleared_number: 0, cleared_count: 0, shown_shell: null });
    assert.deepEqual(upgraded, made.readAll("SELECT type, name, sql FROM sqlite_schema ORDER BY name"));
    assert.equal(made.read("PRAGMA user_version")?.["user_version"], TerminalTables.steps.length);
    made.close();
  });

  it("writes everything of a transaction or nothing, also where SQLite ended it itself", () => {
    TerminalDatabase.create(file, []);
    const database: TerminalDatabase = TerminalDatabase.open(file);
    const add = (id: string): void => void database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position) VALUES (?, 'zsh', '/work', 0, 1)", id);
    const error: Error = new Error("no");

    for (const fail of [(): void => undefined, (): void => void database.run("ROLLBACK")])
      assert.throws(() => database.transaction(() => {
        add("s1");
        fail();
        throw error;
      }), error);
    assert.equal(database.transaction(() => {
      add("s2");
      return "done";
    }), "done");

    assert.deepEqual(database.readAll("SELECT session_id FROM terminals").map(t => t["session_id"]), ["s2"]);
    database.close();
  });

  it("leaves nothing of a removed text in the file or beside it, also when another program kept the log from being emptied", () => {
    TerminalDatabase.create(file, []);
    const database: TerminalDatabase = TerminalDatabase.open(file);
    const other: DatabaseSync = new DatabaseSync(file);
    database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position) VALUES ('s1', 'zsh', ?, 0, 1)", word);
    database.emptyLog();
    assert.equal(hasWord(), true);
    other.exec("BEGIN; SELECT * FROM terminals");
    other.prepare("SELECT * FROM terminals").all();

    database.run("DELETE FROM terminals");
    database.emptyLog();
    assert.equal(hasWord(), true);
    other.close();
    database.transaction(() => database.run("UPDATE terminals SET name = 'x'"));

    assert.equal(hasWord(), false);
    database.close();
    database.emptyLog();
    assert.throws(() => database.read("SELECT 1"), /can't be used in this run/u);
  });
});
