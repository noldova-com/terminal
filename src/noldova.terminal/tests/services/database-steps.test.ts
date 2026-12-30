/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";

import { DataDirectory, type IRuntimePartContext, Migration, ModuleDatabase } from "@noldova/desktop.runtime";
import { FakeModuleLog } from "@noldova/desktop.runtime/testing";

import { SavedMachines } from "../../src/machines/saved-machines.ts";
import { DatabaseSteps } from "../../src/services/database-steps.ts";
import { SavedTerminals } from "../../src/services/saved-terminals.ts";

// The steps people's databases have, as they were given out. Never change a line here to make a test pass: a database made with it no longer opens then, and
// the person has no terminals. A new step gets a new line at the end.
const givenOut: readonly (readonly [string, string])[] = [
  ["create-terminals", "CREATE TABLE terminals (session_id TEXT PRIMARY KEY, shell_id TEXT NOT NULL, folder TEXT NOT NULL, is_panel_terminal INTEGER NOT NULL, " +
    "position INTEGER NOT NULL) STRICT"],
  ["add-terminal-owner", "ALTER TABLE terminals ADD COLUMN owner TEXT"],
  ["add-terminal-opens-tab", "ALTER TABLE terminals ADD COLUMN opens_tab INTEGER NOT NULL DEFAULT 1"],
  ["add-terminal-name", "ALTER TABLE terminals ADD COLUMN name TEXT"],
  ["add-terminal-folder-reported", "ALTER TABLE terminals ADD COLUMN is_folder_reported INTEGER NOT NULL DEFAULT 0"],
  ["add-terminal-nonce", "ALTER TABLE terminals ADD COLUMN nonce TEXT"],
  ["add-terminal-commands", "ALTER TABLE terminals ADD COLUMN commands TEXT"],
  ["add-terminal-window-key", "ALTER TABLE terminals ADD COLUMN window_key TEXT"],
  ["create-machines", "CREATE TABLE machines (id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, port INTEGER, has_user INTEGER NOT NULL, position INTEGER NOT NULL)"],
  ["add-terminal-cleared", "ALTER TABLE terminals ADD COLUMN cleared TEXT"],
  ["create-machine-sections", "CREATE TABLE machine_sections (name TEXT PRIMARY KEY, is_open INTEGER NOT NULL)"]
];
const folders: string[] = [];
const databases: ModuleDatabase[] = [];

async function openAsync(folder: string, steps: readonly Migration[]): Promise<ModuleDatabase> {
  const database: ModuleDatabase = await ModuleDatabase.openAsync(new DataDirectory(folder), "terminal", steps);
  databases.push(database);
  return database;
}

afterEach(async () => {
  for (const database of databases.splice(0))
    database.close();
  for (const folder of folders.splice(0))
    await rm(folder, { recursive: true, force: true });
});

describe("DatabaseSteps", () => {
  it("begins with every step given out so far, in that order and unchanged", () => {
    const steps = DatabaseSteps.all.map(t => [t.id, t.statements.join(";")]);

    assert.deepEqual(steps.slice(0, givenOut.length), givenOut);
    assert.equal(steps.length, givenOut.length, "Add the new step's line at the end of the list above.");
  });

  // 5 steps: the versions given out before; 8: with windows; 9: with machines; 10: with cleared text.
  it.each([5, 8, 9, 10])("opens a database that has the first %i steps and gives back its terminals, windows and machines", async count => {
    const folder: string = await mkdtemp(path.join(tmpdir(), "terminal-steps-"));
    folders.push(folder);
    const earlier: ModuleDatabase = await openAsync(folder, givenOut.slice(0, count).map(([id, statement]) => new Migration(id, [statement])));
    earlier.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position, name) VALUES ('s1', 'zsh', '/work', 0, 1, 'Server')");
    if (count >= 8)
      earlier.run("UPDATE terminals SET window_key = 'w2'");
    if (count >= 9)
      earlier.run("INSERT INTO machines (id, name, address, port, has_user, position) VALUES ('m1', 'Box', 'box.example', 2222, 0, 1)");
    databases.pop()?.close();

    const database: ModuleDatabase = await openAsync(folder, DatabaseSteps.all);

    const [terminal, ...others] = new SavedTerminals(database, new FakeModuleLog()).list();
    assert.deepEqual([terminal?.sessionId, terminal?.shellId, terminal?.folder, terminal?.name, terminal?.windowKey, terminal?.cleared, others.length],
      ["s1", "zsh", "/work", "Server", count >= 8 ? "w2" : null, null, 0]);
    const machines = new SavedMachines({ database, registerMethod: () => undefined } as unknown as IRuntimePartContext).list();
    assert.deepEqual(machines, count >= 9 ? [{ id: "m1", name: "Box", address: "box.example", port: 2222 }] : []);
  });
});
