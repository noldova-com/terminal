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
import { afterEach, beforeEach, describe, it } from "vitest";

import { ClearPlace } from "../../src/models/clear-place.ts";
import type { ShellRecord } from "../../src/models/shell-record.ts";
import { ShellRecords } from "../../src/services/shell-records.ts";
import { TerminalClears } from "../../src/services/terminal-clears.ts";
import { MemoryTerminalDatabase } from "../fixtures/memory-terminal-database.fixture.ts";

describe("TerminalClears", () => {
  const diskError: Error = new Error("disk I/O error");
  let database: MemoryTerminalDatabase;
  let logged: unknown[];
  let told: (readonly [string, boolean])[];
  let clears: TerminalClears;
  let records: ShellRecords;

  beforeEach(() => {
    database = new MemoryTerminalDatabase();
    for (const id of ["t1", "t2"])
      database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position) VALUES (?, 'zsh', '/work', 0, 1)", id);
    logged = [];
    told = [];
    clears = new TerminalClears(database, t => logged.push(t));
    clears.onFailed((terminalId, hasFailed) => told.push([terminalId, hasFailed]));
    records = new ShellRecords(database, clears, new FakeModuleLog(), "run");
  });

  afterEach(() => database[Symbol.dispose]());

  const failOn = (pattern: RegExp): void => {
    database.onStep = t => {
      if (pattern.test(t))
        throw diskError;
    };
  };
  const addText = (record: ShellRecord): void => void database.run("INSERT INTO lines (text_id, bytes, records) SELECT text_id, 1, 'x' FROM shells WHERE id = ?", record.id);
  const texts = (): number => Number(database.read("SELECT COUNT(*) AS count FROM lines")?.["count"]);
  const saved = (terminalId: string): readonly unknown[] => Object.values(database.read("SELECT cleared_number, cleared_count FROM terminals WHERE session_id = ?", terminalId) ?? {});

  it("saves a program's clear at once, removes the text from before it, and tells who follows", () => {
    const first: ShellRecord = records.begin("t1")!;
    addText(first);
    const second: ShellRecord = records.begin("t1")!;
    let writes: number = 0;
    clears.follow(() => writes++);

    clears.clear("t1", new ClearPlace(second.place.number, 1));

    assert.deepEqual([saved("t1"), saved("t2"), texts(), writes, clears.isWaiting("t1")], [[2, 1], [0, 0], 0, 1, false]);
    assert.deepEqual(records.list().map(t => t.place.count), [0, 1]);
    assert.deepEqual([database.emptied, logged, told], [1, [], []]);
  });

  it("counts only the latest of several clears, in whatever order they come", () => {
    records.begin("t1");
    clears.clear("t1", new ClearPlace(1, 3));
    clears.clear("t1", new ClearPlace(1, 2));

    assert.deepEqual([saved("t1"), clears.isWaiting("t1")], [[1, 3], false]);
  });

  it("holds a clear that can't be saved, hides what is before it, tells it once, and saves it with the next write of its terminal", () => {
    const record: ShellRecord = records.begin("t1")!;
    addText(record);
    failOn(/^UPDATE terminals/u);
    clears.clear("t1", new ClearPlace(1, 1));
    clears.tryAgain();

    assert.deepEqual([saved("t1"), texts(), clears.isWaiting("t1"), records.isSeen(record)], [[0, 0], 1, true, false]);
    assert.deepEqual([clears.placeOf("t1"), clears.waitingOf("t1"), clears.waitingOf("t2"), clears.placeOf("gone")], [new ClearPlace(1, 1), new ClearPlace(1, 1), null, null]);
    assert.deepEqual([logged, told], [[diskError], [["t1", true]]]);

    database.onStep = () => undefined;
    clears.tryAgain();

    assert.deepEqual([saved("t1"), texts(), clears.isWaiting("t1"), told], [[1, 1], 0, false, [["t1", true], ["t1", false]]]);
  });

  it("holds a clear that can't be saved also where nobody wants to be told", () => {
    records.begin("t1");
    const silent: TerminalClears = new TerminalClears(database, t => logged.push(t));
    failOn(/^COMMIT/u);

    silent.clear("t1", new ClearPlace(1, 1));

    assert.deepEqual([silent.isWaiting("t1"), logged, told], [true, [diskError], []]);
  });

  it("takes back the clear with the write that fails after it, and forgets it with the terminal's row", () => {
    records.begin("t1");
    failOn(/^COMMIT/u);
    clears.clear("t1", new ClearPlace(1, 1));
    assert.deepEqual([saved("t1"), clears.isWaiting("t1")], [[0, 0], true]);
    database.onStep = () => undefined;

    clears.transaction(() => clears.removeRow("t1"));

    assert.deepEqual([clears.placeOf("t1"), clears.isWaiting("t1"), told], [null, false, [["t1", true], ["t1", false]]]);
  });

  it("writes no clear of an older shell for a later one, nor one that a later clear already holds", () => {
    records.begin("t1");
    failOn(/^UPDATE terminals/u);
    clears.clear("t1", new ClearPlace(1, 1));
    database.onStep = () => undefined;

    clears.transaction(() => clears.apply("t1", 2));
    assert.deepEqual([saved("t1"), clears.isWaiting("t1")], [[0, 0], true]);
    clears.transaction(() => clears.raise("t1", new ClearPlace(5, 0)));
    clears.tryAgain();

    assert.deepEqual([saved("t1"), clears.isWaiting("t1")], [[5, 0], false]);
  });

  it("gives every shell a higher number than all shells and clears before it, and guesses none that it can't read", () => {
    records.begin("t1");
    assert.equal(clears.nextNumber(), 2);
    database.run("UPDATE terminals SET cleared_number = 7 WHERE session_id = 't2'");
    assert.equal(clears.nextNumber(), 8);
    failOn(/^SELECT MAX/u);

    assert.throws(() => clears.nextNumber(), diskError);
  });

  it("gives a shell without a record its number later when it can't be read, before every shell that starts after it", () => {
    failOn(/^SELECT MAX/u);
    const held: number = clears.reserveNumber();
    clears.clear("t1", new ClearPlace(held, 1));
    assert.deepEqual([clears.isWaiting("t1"), logged.length], [true, 2]);
    database.onStep = () => undefined;

    const next: ShellRecord = records.begin("t1")!;
    clears.tryAgain();

    assert.deepEqual([next.place.number, saved("t1"), records.isSeen(next), clears.reserveNumber()], [2, [1, 1], true, 3]);
  });
});
