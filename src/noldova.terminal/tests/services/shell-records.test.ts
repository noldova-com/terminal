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

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { afterEach, describe, it } from "vitest";

import { ClearPlace } from "../../src/models/clear-place.ts";
import type { ShellRecord } from "../../src/models/shell-record.ts";
import { ShellRecords } from "../../src/services/shell-records.ts";
import { TerminalClears } from "../../src/services/terminal-clears.ts";
import { TerminalDatabase } from "../../src/services/terminal-database.ts";
import { MemoryTerminalDatabase } from "../fixtures/memory-terminal-database.fixture.ts";

const databases: MemoryTerminalDatabase[] = [];
const none: ReadonlySet<string> = new Set<string>();

/** One database, and a run of the app on it. */
class Store {
  public readonly database: MemoryTerminalDatabase = new MemoryTerminalDatabase();
  public readonly log: FakeModuleLog = new FakeModuleLog();
  public clears: TerminalClears = new TerminalClears(this.database, () => undefined);
  public records: ShellRecords = new ShellRecords(this.database, this.clears, this.log);

  public constructor() {
    databases.push(this.database);
    for (const id of ["t1", "t2"])
      this.database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position) VALUES (?, 'zsh', '/work', 0, 1)", id);
  }

  public restart(): void {
    this.clears = new TerminalClears(this.database, () => undefined);
    this.records = new ShellRecords(this.database, this.clears, this.log);
  }

  public begin(terminalId: string = "t1", livesOn: boolean = true): ShellRecord {
    const record: ShellRecord = this.records.begin(terminalId)!;
    if (livesOn)
      assert.ok(this.records.start(record, "nonce"));
    return this.of(record.id);
  }

  /** A shell that host `hostId` has. */
  public living(hostId: string = "h1", terminalId: string = "t1"): ShellRecord {
    const { id, key } = this.begin(terminalId);
    this.records.settle({ hostId, keys: [key, ...this.records.list().map(t => t.key)], mayOthersRun: true }, none);
    return this.of(id);
  }

  public of(id: string): ShellRecord {
    return this.records.list().find(t => t.id === id)!;
  }

  public get states(): readonly string[] {
    return this.records.list().map(t => t.state);
  }

  /** Every row of both tables, byte for byte. */
  public get rows(): string {
    return JSON.stringify(["shells", "terminals"].map(t => this.database.readAll(`SELECT * FROM ${t} ORDER BY position, 1`)));
  }

  /** The name a shell's record has for its text. */
  public textOf(id: string): string | null {
    const row = this.database.read("SELECT text_id FROM shells WHERE id = ?", id);
    return Object.isUndefined(row) ? null : String(row["text_id"]);
  }

  public addText(id: string): void {
    this.database.run("INSERT INTO lines (text_id, bytes, records) SELECT text_id, 1, 'x' FROM shells WHERE id = ?", id);
    this.database.run("INSERT INTO screens (text_id, revision, saved_at, is_closed, is_running, records) SELECT text_id, 1, 1, 0, 0, 'x' FROM shells WHERE id = ?", id);
  }

  /** The texts there are, each by its name. */
  public get texts(): readonly unknown[] {
    const [lines, screens] = ["lines", "screens"].map(t => this.database.readAll(`SELECT text_id FROM ${t} ORDER BY text_id`).map(u => u["text_id"]));
    assert.deepEqual(lines, screens);
    return lines!;
  }

  public shownOf(terminalId: string): unknown {
    return this.database.read("SELECT shown_shell FROM terminals WHERE session_id = ?", terminalId)?.["shown_shell"];
  }
}

/** Everything that writes one record. */
const writes: readonly (readonly [string, (records: ShellRecords, record: ShellRecord, hostId: string | null) => unknown])[] = [
  ["end", (t, record, hostId) => t.end(record, hostId)],
  ["close", (t, record, hostId) => t.close(record, hostId)],
  ["remove", (t, record, hostId) => t.remove(record, hostId)],
  ["begin after it", (t, record, hostId) => t.begin("t1", record, hostId)],
  ["clear", (t, record, hostId) => t.clear(record, hostId, "mark")?.record ?? null],
  ["place", (t, record, hostId) => t.place(record, hostId, "t2", "mark")]
];

afterEach(() => {
  for (const database of databases.splice(0))
    database[Symbol.dispose]();
});

describe("ShellRecords", () => {
  it.each(writes)("writes a shell that may run only with the id of its own host: %s", (_, write) => {
    const store: Store = new Store();
    const record: ShellRecord = store.living("h1");
    const before: string = store.rows;

    const refused: readonly unknown[] = [null, "h2", ""].map(t => write(store.records, record, t));

    assert.equal(store.rows, before);
    assert.ok(refused.every(t => t === false || Object.isNull(t)));
    assert.ok(write(store.records, record, "h1"));
    assert.notEqual(store.rows, before);
  });

  it.each(writes)("lets only the run that starts a shell write it until a host has it, and anyone once it's over: %s", (_, write) => {
    const store: Store = new Store();
    const own: ShellRecord = store.begin();
    const earlier: ShellRecord = store.begin();
    // Of another terminal, since a clear also removes what is over in its own.
    const over: ShellRecord = store.begin("t2", false);
    const run: ShellRecords = store.records;
    store.restart();
    const before: string = store.rows;

    assert.ok(!write(store.records, earlier, null));
    assert.ok(!write(store.records, earlier, "h1"));
    assert.equal(store.rows, before);
    assert.ok(write(run, own, null));
    if (_ !== "close" && _ !== "end")
      assert.ok(write(store.records, over, null));
  });

  it("gives each new shell a record and a text of its own, and makes it the one its terminal shows", () => {
    const store: Store = new Store();
    const [first, second]: readonly ShellRecord[] = [store.begin(), store.begin()];

    assert.equal(new Set<string | null>([first!, second!].flatMap(t => [t.id, t.key, store.textOf(t.id)])).size, 6);
    assert.deepEqual([store.shownOf("t1"), store.states], [second!.id, ["Pending", "Pending"]]);
  });

  it("counts a shell as one that can live on only from its start, and lets it do so only when that was written", () => {
    const store: Store = new Store();
    const record: ShellRecord = store.records.begin("t1")!;
    store.restart();
    store.records.settle({ hostId: null, keys: [], mayOthersRun: true }, none);
    const before: string = store.of(record.id).state;

    assert.deepEqual([before, store.records.start(record, "n1"), store.records.start(record, "n2"), store.of(record.id).state, store.of(record.id).nonce],
      ["Over", true, false, "Pending", "n1"]);
  });

  it("gives the next shell of a terminal a text of its own, and leaves that of an earlier one that may still run with a record that is over, in the same write", () => {
    const store: Store = new Store();
    const over: ShellRecord = store.begin("t1", false);
    store.addText(over.id);
    const second: ShellRecord = store.records.begin("t1", over)!;
    store.addText(second.id);
    const texts: readonly unknown[] = [over, second].map(t => store.textOf(t.id));
    store.records.start(second, null);
    store.records.settle({ hostId: "h1", keys: [second.key], mayOthersRun: true }, none);
    const third: ShellRecord = store.records.begin("t1", store.of(second.id), "h1")!;

    const list: readonly ShellRecord[] = store.records.list();
    assert.deepEqual(list.map(t => [t.state, t.isClosed]), [["Over", false], ["Living", true], ["Over", false], ["Over", false]]);
    assert.deepEqual([store.textOf(list[0]!.id), store.textOf(list[2]!.id), [...store.texts].sort()], [...texts, [...texts].sort()]);
    assert.deepEqual([store.shownOf("t1"), texts.includes(store.textOf(third.id))], [third.id, false]);
  });

  it("makes a start sure, and keeps its host, once one answer names the host and the shell together", () => {
    const store: Store = new Store();
    const { id, key }: ShellRecord = store.begin();

    store.records.settle({ hostId: null, keys: [key], mayOthersRun: false }, none);
    const early: string = store.of(id).state;
    store.records.settle({ hostId: "h1", keys: [key], mayOthersRun: true }, none);
    store.records.settle({ hostId: "h2", keys: [key], mayOthersRun: true }, none);

    assert.deepEqual([early, store.of(id).state, store.of(id).hostId], ["Pending", "Living", "h1"]);
  });

  it.each([
    ["its own host doesn't name it", "h1", true, true],
    ["another host answers, and more can run", "h2", true, false],
    ["another host answers, and no more can run", "h2", false, true],
    ["no host runs", null, false, true],
    ["this version's host doesn't run, and another can", null, true, false]
  ])("counts a shell that lived as over exactly when that is sure: %s", (_, hostId, mayOthersRun, isOver) => {
    const store: Store = new Store();
    const record: ShellRecord = store.living("h1");
    const closing: ShellRecord = store.living("h1");
    store.records.close(closing, "h1");
    const before: string = store.rows;

    const over: readonly ShellRecord[] = store.records.settle({ hostId, keys: [], mayOthersRun }, none);

    assert.deepEqual(over.map(t => t.id), isOver ? [record.id, closing.id] : []);
    if (isOver)
      assert.deepEqual(store.records.list().map(t => [t.id, t.state]), [[record.id, "Over"]]);
    else
      assert.equal(store.rows, before);
  });

  it("ends no start of this run that was still under way when the question was asked", () => {
    const store: Store = new Store();
    const [going, settled]: readonly ShellRecord[] = [store.begin(), store.begin()];

    store.records.settle({ hostId: null, keys: [], mayOthersRun: false }, new Set<string>([settled!.id]));

    assert.deepEqual([store.of(going!.id).state, store.of(settled!.id).state], ["Pending", "Over"]);
  });

  it("ends a start of an earlier run when a second run misses it too, and never while another host can have it", () => {
    const store: Store = new Store();
    store.begin();
    const seen: string[] = [];
    const ask = (mayOthersRun: boolean): void => {
      store.records.settle({ hostId: null, keys: [], mayOthersRun }, none);
      seen.push(...store.states);
    };
    store.restart();
    ask(true);
    ask(false);
    ask(false);
    store.restart();
    ask(true);
    ask(false);

    assert.deepEqual(seen, ["Pending", "Pending", "Pending", "Pending", "Over"]);
  });

  it("puts all older text of a terminal out of reach with a clear, also that of a shell nobody can reach", () => {
    const store: Store = new Store();
    const older: ShellRecord = store.living("h1");
    const shown: ShellRecord = store.begin();
    for (const { id } of [older, shown])
      store.addText(id);
    const unreached: string = JSON.stringify(store.of(older.id));
    const [olderText, shownText] = [older, shown].map(t => store.textOf(t.id));

    const cleared: ShellRecord = store.records.clear(shown, null, "mark")!.record;
    assert.deepEqual(store.texts, []);
    const numbers: readonly number[] = [cleared.place.number, store.of(older.id).place.number, store.begin().place.number];

    assert.deepEqual(numbers, [3, 1, 4]);
    assert.equal(JSON.stringify(store.of(older.id)), unreached);
    assert.deepEqual([cleared.cleared, store.textOf(shown.id) === shownText], ["mark", false]);
    // Its host is there again: its text is thrown away in the one write that gives it the newest number.
    const back: ShellRecord = store.records.place(older, "h1", "t1", "all")!;
    assert.deepEqual([back.place.number, back.cleared, store.textOf(back.id) === olderText, back.state], [5, "all", false, "Living"]);
  });

  it("keeps the latest clear of a terminal, also when an older shell's one is written only in a later run", () => {
    const store: Store = new Store();
    const [older, newer]: readonly ShellRecord[] = [store.living("h1"), store.begin()];
    store.addText(newer!.id);
    store.clears.clear("t1", new ClearPlace(newer!.place.number, 1));
    store.addText(newer!.id);
    const before: string = store.rows;

    store.restart();
    store.clears.clear("t1", new ClearPlace(older!.place.number, 5));
    assert.deepEqual([store.rows, store.texts], [before, [store.textOf(newer!.id)]]);
  });

  it("records a shell nobody knew of once, with the end of all it printed in the same write", () => {
    const store: Store = new Store();
    const found: ShellRecord = store.records.adopt("t1", "h1", "left", "all")!;
    const again: ShellRecord = store.records.adopt("t2", "h1", "left", "more")!;
    const beside: ShellRecord = store.records.adopt("t2", "h2", "left", "all")!;

    assert.deepEqual([found.key, found.state, found.cleared, store.shownOf("t1")], ["left", "Living", "all", found.id]);
    assert.deepEqual([again, store.records.list().length, beside.id === found.id], [found, 2, false]);
    assert.throws(() => store.database.run("UPDATE shells SET host_id = 'h1'"), /UNIQUE/u);
  });

  it.each([
    ["its own terminal wasn't cleared", false, false, true],
    ["its own terminal was cleared since", true, false, false],
    ["its own terminal is gone", false, true, false]
  ])("lets a shell's text come along to another terminal only when its own one could show it: %s", (_, isCleared, isGone, comesAlong) => {
    const store: Store = new Store();
    store.records.clear(store.begin("t2"), null, "mark");
    const record: ShellRecord = store.living("h1");
    if (isCleared)
      store.records.clear(store.begin("t1"), null, "mark");
    if (isGone)
      store.database.run("DELETE FROM terminals WHERE session_id = 't1'");
    store.database.run("UPDATE terminals SET shown_shell = ? WHERE session_id = 't1'", record.id);

    store.addText(record.id);
    const textId: unknown = store.textOf(record.id);

    const placed: ShellRecord = store.records.place(record, "h1", "t2", "all")!;

    assert.deepEqual([placed.terminalId, placed.place.number > record.place.number, store.textOf(record.id) === textId, placed.cleared],
      comesAlong ? ["t2", true, true, null] : ["t2", true, false, "all"]);
    assert.deepEqual(store.texts, comesAlong ? [textId] : []);
    assert.deepEqual([store.shownOf("t1") ?? null, store.shownOf("t2")], [null, record.id]);
    // What came along is of that terminal now: a clear there takes it out, and a second move decides anew.
    assert.equal(store.records.place(placed, "h1", "t2", "later")!.cleared, placed.cleared);
  });

  it("clears only the terminal that has the shell now, and gives no shell to a terminal that isn't there", () => {
    const store: Store = new Store();
    const old: ShellRecord = store.living("h1");
    store.records.place(old, "h1", "t2", "all");
    const before: string = store.rows;

    assert.deepEqual([store.records.clear(old, "h1", "mark"), store.records.place(store.of(old.id), "h1", "gone", "all")], [null, null]);
    assert.equal(store.rows, before);
  });

  it("takes a key for the shell of the host that named it, not for another host's shell of that key", () => {
    const store: Store = new Store();
    const [first, second]: readonly ShellRecord[] = ["h1", "h2"].map(t => store.records.adopt("t1", t, "left", "all")!);

    store.records.settle({ hostId: "h2", keys: ["left"], mayOthersRun: true }, none);
    const early: readonly string[] = store.states;
    store.records.settle({ hostId: "h2", keys: ["left"], mayOthersRun: false }, none);

    assert.deepEqual([early, store.of(first!.id).state, store.of(second!.id).state], [["Living", "Living"], "Over", "Living"]);
  });

  it("ends a start the person closed as late as any other start: closing it says nothing of whether it can still come", () => {
    const store: Store = new Store();
    const { id, key }: ShellRecord = store.begin();
    store.records.close(store.of(id), null);
    const nobody = { hostId: null, keys: [], mayOthersRun: false };
    const seen: unknown[] = [];

    store.records.settle(nobody, none);
    seen.push(store.states);
    store.restart();
    store.records.settle(nobody, none);
    seen.push(store.states);
    store.records.settle({ hostId: "h1", keys: [key], mayOthersRun: false }, none);
    seen.push([store.of(id).state, store.of(id).isClosed]);
    store.records.settle({ hostId: "h1", keys: [], mayOthersRun: false }, none);
    seen.push(store.states);

    assert.deepEqual(seen, [["Pending"], ["Pending"], ["Living", true], []]);
  });

  it("keeps a closed shell as closing until its end is sure, over a restart too", () => {
    const store: Store = new Store();
    const record: ShellRecord = store.living("h1");
    store.records.close(record, "h1");
    store.restart();
    const kept: readonly string[] = store.states;
    const closed: boolean = store.of(record.id).isClosed;
    store.records.remove(record, "h2");
    const other: number = store.records.list().length;
    store.records.remove(record, "h1");

    assert.deepEqual([kept, closed, other, store.records.list().length], [["Living"], true, 1, 0]);
  });

  it("forgets a closed terminal in one write: what ended goes, the shell it shows is closed, and another one that may run stays", () => {
    const store: Store = new Store();
    const over: ShellRecord = store.begin("t1", false);
    const other: ShellRecord = store.living("h2");
    const shown: ShellRecord = store.living("h1");
    for (const { id } of [over, other, shown])
      store.addText(id);
    const text: string | null = store.textOf(other.id);

    const forgotten = store.records.forgetTerminal("t1", null, "h1", true)!;

    assert.deepEqual([forgotten.removed.map(t => t.id), forgotten.closed?.id, store.of(shown.id).isClosed, store.of(other.id).isClosed], [[over.id], shown.id, true, false]);
    assert.deepEqual([store.texts, store.clears.placeOf("t1")], [[text], null]);
  });

  it("leaves a shell alone that moved to another terminal when its old terminal is forgotten or starts its next shell", () => {
    const store: Store = new Store();
    const old: ShellRecord = store.living("h1");
    const moved: ShellRecord = store.records.place(old, "h1", "t2", "all")!;
    store.addText(moved.id);
    const text: string | null = store.textOf(moved.id);

    const next: ShellRecord = store.records.begin("t1", old, "h1")!;
    assert.deepEqual([next.terminalId, store.shownOf("t1"), store.states], ["t1", next.id, ["Living", "Over"]]);
    const forgotten = store.records.forgetTerminal("t1", old, "h1", true)!;

    assert.deepEqual([forgotten.removed.map(t => t.id), forgotten.closed], [[next.id], null]);
    assert.deepEqual([store.of(moved.id), store.textOf(moved.id), store.texts, store.shownOf("t2")], [moved, text, [text], moved.id]);
  });

  it.each([
    ["clear", (records, shell) => records.clear(shell, "h1", "mark")],
    ["clear without a record", records => records.clearTerminal("t1")],
    ["close", (records, shell) => records.close(shell, "h1")],
    ["move after a clear that waited", (records, shell) => records.place(shell, "h1", "t2", "mark"), true],
    ["forget", (records, shell) => records.forgetTerminal("t1", shell, "h1", true)],
    ["sweep", (records, shell, database) => {
      records.end(shell, "h1");
      database.run("DELETE FROM terminals WHERE session_id = 't1'");
      return records.sweep();
    }]
  ] as const satisfies readonly (readonly [string, (records: ShellRecords, shell: ShellRecord, database: TerminalDatabase) => unknown, boolean?])[])("leaves nothing of a removed text in the file or the log beside it, without a call of its own for that: %s", (_, remove, isCleared: boolean = false) => {
    const word: string = "a word nobody else has";
    const folder: string = mkdtempSync(path.join(tmpdir(), "terminal-shell-records-"));
    const file: string = path.join(folder, "terminals.sqlite");
    TerminalDatabase.create(file, []);
    const database: TerminalDatabase = TerminalDatabase.open(file);
    try {
      const clears: TerminalClears = new TerminalClears(database, () => undefined);
      const records: ShellRecords = new ShellRecords(database, clears, new FakeModuleLog());
      const hasWord = (): boolean => readdirSync(folder).some(t => readFileSync(path.join(folder, t)).includes(word));
      for (const id of ["t1", "t2"])
        database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position) VALUES (?, 'zsh', '/work', 0, 1)", id);
      const shell: ShellRecord = records.adopt("t1", "h1", "key", "all")!;
      database.run("INSERT INTO lines (text_id, bytes, records) SELECT text_id, 1, ? FROM shells", word);
      database.run("INSERT INTO screens (text_id, revision, saved_at, is_closed, is_running, records) SELECT text_id, 1, 1, 0, 0, ? FROM shells", word);
      if (isCleared) {
        // As another program holds the file while the terminal is cleared.
        database.run("CREATE TEMP TRIGGER no_clear BEFORE UPDATE ON main.terminals BEGIN SELECT RAISE(ABORT, 'no'); END");
        clears.clear("t1", new ClearPlace(shell.place.number, 1));
        database.run("DROP TRIGGER no_clear");
      }
      assert.deepEqual([hasWord(), clears.isWaiting("t1")], [true, isCleared]);

      assert.ok(remove(records, shell, database));

      assert.equal(hasWord(), false);
    }
    finally {
      database.close();
      rmSync(folder, { recursive: true });
    }
  });

  it("closes the shell that it's told a terminal shows, and nothing of one that another host has", () => {
    const store: Store = new Store();
    const [shown, later]: readonly [ShellRecord, ShellRecord] = [store.living("h1"), store.living("h1")];

    assert.equal(store.records.forgetTerminal("t1", shown, "h2", true)!.closed, null);
    assert.deepEqual([shown, later].map(t => store.of(t.id).isClosed), [false, false]);
  });

  it("keeps a terminal whose window went while a shell of it may still run, with the text of those that ended, and forgets it once none does", () => {
    const store: Store = new Store();
    const over: ShellRecord = store.begin("t1", false);
    const living: ShellRecord = store.living("h1");

    const kept = store.records.forgetTerminal("t1", null, "h1", false)!;
    assert.deepEqual([kept.removed, kept.closed, Object.isNull(store.clears.placeOf("t1"))], [[], null, false]);
    store.records.end(living, "h1");
    const gone = store.records.forgetTerminal("t1", null, null, false)!;

    assert.deepEqual([gone.removed.map(t => t.id), store.clears.placeOf("t1"), store.states], [[over.id, living.id], null, []]);
  });

  it("removes what is over and has nothing to show, with its text, and empties the log after it", () => {
    const store: Store = new Store();
    const [cleared, left, gone]: readonly ShellRecord[] = [store.begin("t1", false), store.begin("t2", false), store.begin("t3", false)];
    for (const { id } of [cleared!, left!, gone!])
      store.addText(id);
    const text: string | null = store.textOf(left!.id);
    store.database.run("UPDATE terminals SET cleared_number = 1, cleared_count = 1 WHERE session_id = 't1'");

    const swept: readonly ShellRecord[] = store.records.sweep();

    assert.deepEqual([swept.map(t => t.id), store.texts, store.database.emptied], [[cleared!.id, gone!.id], [text], 1]);
    assert.deepEqual(store.records.sweep(), []);
  });

  it("clears a terminal whose shell has no record: all text of it goes, what may run stays, and a later shell is seen", () => {
    const store: Store = new Store();
    const over: ShellRecord = store.begin("t1", false);
    const living: ShellRecord = store.living("h1");
    store.addText(over.id);
    store.addText(living.id);

    const removed: readonly ShellRecord[] | null = store.records.clearTerminal("t1");

    assert.deepEqual([removed?.map(t => t.id), store.texts, store.states], [[over.id], [], ["Living"]]);
    assert.deepEqual([store.records.isSeen(living), store.records.isSeen(store.begin("t1")), store.records.isSeen(over)], [false, true, false]);
    assert.equal(store.records.clearTerminal("gone"), null);
    assert.deepEqual(store.log.callsOf("write"), []);
  });

  it("remembers that a shell's text comes from another machine, also for the next shell of its terminal", () => {
    const store: Store = new Store();
    const first: ShellRecord = store.records.begin("t1", null, null, true)!;
    const next: ShellRecord = store.records.begin("t1", first)!;

    assert.deepEqual([first.isRemote, next.isRemote, store.begin("t2").isRemote], [true, true, false]);
  });

  it("reads at one moment, and gives what was read", () => {
    const store: Store = new Store();
    const record: ShellRecord = store.begin();

    assert.deepEqual(store.records.readTogether(() => store.records.list()), [record]);
  });

  it("takes the ended shells right above a shell along to another terminal, back to one that may still run", () => {
    const store: Store = new Store();
    const first: ShellRecord = store.begin("t1", false);
    const running: ShellRecord = store.living("h1");
    const above: ShellRecord = store.begin("t1", false);
    const moved: ShellRecord = store.living("h1");

    const placed: ShellRecord = store.records.place(moved, "h1", "t2", "all")!;

    assert.deepEqual([first, running, above, moved].map(t => store.of(t.id).terminalId), ["t1", "t1", "t2", "t2"]);
    assert.ok(store.of(above.id).place.number < placed.place.number);
  });

  it("writes nothing for a shell or a terminal that is gone, or whose row can't be written", () => {
    const store: Store = new Store();
    const record: ShellRecord = store.begin("t1", false);
    const gone: ShellRecord = store.begin("t1", false);
    assert.ok(store.records.remove(gone, null));
    const before: string = store.rows;

    assert.deepEqual([store.records.place(gone, null, "t1", "all"), store.records.isSeen(gone), store.records.close(gone, null)], [null, false, false]);
    assert.equal(store.records.adopt("t1", "h1", "left", "all", () => false), null);
    assert.equal(store.records.place(record, null, "t2", "all", () => false), null);
    assert.equal(store.rows, before);
    store.database.run("DELETE FROM terminals WHERE session_id = 't1'");
    assert.equal(store.records.clear(record, null, "mark"), null);

    assert.deepEqual(store.states, ["Over"]);
    assert.deepEqual(store.log.callsOf("write"), []);
  });

  it("says when nothing could be written, and leaves all of it as it was", () => {
    const store: Store = new Store();
    const record: ShellRecord = store.living("h1");
    const before: string = store.rows;
    store.database.onStep = t => {
      if (!/^\s*SELECT/u.test(t))
        throw new Error("disk I/O error");
    };

    assert.deepEqual([store.records.begin("t1"), store.records.clear(record, "h1", "mark"), store.records.close(record, "h1"),
      store.records.settle({ hostId: "h1", keys: [], mayOthersRun: false }, none).length, store.records.sweep()], [null, null, false, 0, []]);
    store.database.onStep = () => undefined;
    assert.equal(store.rows, before);
    assert.equal(store.log.callsOf("write").length, 5);
  });
});
