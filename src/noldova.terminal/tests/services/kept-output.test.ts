/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { TerminalLine, TerminalTextRun } from "@noldova/terminal.protocol";
import { beforeEach, describe, it } from "vitest";

import { ClearPlace } from "../../src/models/clear-place.ts";
import type { KeptText } from "../../src/models/kept-text.ts";
import type { KeptOutput, OutputPlace, SavedState } from "../../src/services/kept-output.ts";
import type { KeptTexts, SaveResult } from "../../src/services/kept-texts.ts";
import { ShellRecords } from "../../src/services/shell-records.ts";
import { FakeModuleLog } from "../fixtures/fake-runtime-part-context.fixture.ts";
import { KeptTextsFixture } from "../fixtures/kept-texts.fixture.ts";
import { MemoryTerminalDatabase } from "../fixtures/memory-terminal-database.fixture.ts";

const open: SavedState = { isClosed: false, isRunning: false, running: null };
const rows: WeakMap<KeptOutput, number> = new WeakMap<KeptOutput, number>();
const placeOf = (output: KeptOutput): OutputPlace => ({ piece: 0, row: rows.get(output) ?? 0 });

/** Hands over one row, as a terminal does from which none is missing. */
function add(output: KeptOutput, records: string): void {
  const start: OutputPlace = placeOf(output);
  rows.set(output, start.row + 1);
  output.append(records, start, placeOf(output));
}

function put(output: KeptOutput, state: SavedState, screen: string): void {
  output.save(state, screen, placeOf(output));
}

describe("KeptOutput", () => {
  const line = (text: string): string => `${JSON.stringify({ line: { text } })}\n`;
  /** A line as the terminal writes it, which can be read back. */
  const whole = (text: string): string => `${JSON.stringify({ line: new TerminalLine(text, false, [new TerminalTextRun(text.length, -1, -1, 0)]).toJson() })}\n`;
  let database: MemoryTerminalDatabase;
  let fixture: KeptTextsFixture;
  let texts: KeptTexts;
  let output: KeptOutput;

  beforeEach(() => {
    database = new MemoryTerminalDatabase();
    fixture = new KeptTextsFixture(database);
    fixture.addShell("s1");
    texts = fixture.start();
    output = fixture.open(texts, "s1");
  });

  const read = (id: string = "s1"): readonly unknown[] =>
    ["lines", "screens"].flatMap(t => database.readAll(`SELECT ${t}.records FROM ${t} JOIN shells USING (text_id) WHERE shells.id = ? ORDER BY ${t}.rowid`, id))
      .flatMap(t => String(t["records"]).split("\n").filter(u => u !== "").map(u => (JSON.parse(u) as { line?: { text: string } }).line?.text ?? "End"));

  /** Every statement whose text has `part` fails until the next call. */
  const failAt = (part: string | null): void => {
    database.onStep = t => {
      if (!Object.isNull(part) && t.includes(part))
        throw new Error("disk I/O error");
    };
  };

  it.each(["AND is_closed = 0", "INSERT INTO lines", "UPDATE screens", "DELETE FROM removals", "SELECT id, bytes", "COALESCE(SUM", "COMMIT"])(
    "leaves no line out when a save fails at %s, and keeps what stood there until the next one", step => {
      add(output, line("one"));
      put(output, open, line("screen"));
      add(output, line("two"));
      add(output, line("three"));
      failAt(step);
      put(output, open, line("next"));
      put(output, open, line("next"));
      failAt(null);
      assert.deepEqual([read(), fixture.logged.length], [["one", "screen"], 1]);

      put(output, open, line("next"));
      assert.deepEqual(read(), ["one", "two", "three", "next"]);
    });

  it.each(["INSERT INTO lines", "UPDATE screens", "COMMIT"])(
    "goes on right behind what is there once a playback has come to the place of the last save, also when it first fails at %s, and a program's clear before that place erases nothing", step => {
      add(output, line("before"));
      put(output, open, line("before screen"));
      output.close();
      const next: KeptOutput = fixture.open(texts, "s1", true);
      next.wait(true, true);
      add(next, line("played"));
      next.clear(false);
      put(next, open, line("too early"));
      assert.deepEqual(read(), ["before", "before screen"]);
      next.countClears();
      assert.deepEqual([next.begin(), next.begin()], [true, false]);
      add(next, line("after"));
      failAt(step);
      put(next, open, line("screen"));
      failAt(null);
      assert.deepEqual(read(), ["before", "before screen"]);

      put(next, open, line("screen"));
      put(next, open, line("screen 2"));
      assert.deepEqual(read(), ["before", "before screen", "after", "screen 2"]);
    });

  it("leaves a gap where something couldn't be drawn, also right at the place where a playback goes on, and replaces nothing", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    output.report(new Error("it could not be drawn"));
    put(output, open, line("two"));
    output.close();
    const next: KeptOutput = fixture.open(texts, "s1", true);
    next.wait(true);
    next.report(new Error("it could not be drawn"));
    next.begin();
    put(next, open, line("three"));

    assert.deepEqual(read(), ["one", "screen", "End", "\u{2026}", "two", "End", "\u{2026}", "three"]);
  });

  it("takes a playback from its place on also where nothing is saved yet, and knows no text of a shell without a record", () => {
    output.close();
    const next: KeptOutput = fixture.open(texts, "s1", true);
    next.wait();
    add(next, line("played"));
    next.begin();
    add(next, line("after"));
    put(next, open, line("screen"));

    assert.deepEqual(read(), ["after", "screen"]);
    assert.equal(texts.idOf("gone"), null);
  });

  it("goes on behind a gap where nothing says that what comes holds what is there", () => {
    add(output, line("before"));
    put(output, open, line("before screen"));
    output.close();
    const next: KeptOutput = fixture.open(texts, "s1");
    put(next, open, String.empty);
    assert.deepEqual(read(), ["before", "before screen"]);
    add(next, line("after"));
    put(next, open, line("screen"));

    assert.deepEqual(read(), ["before", "before screen", "End", "\u{2026}", "after", "screen"]);
  });

  it("keeps the saved screen when a part in between is missing, and when a save comes that knows an older one", () => {
    output.append(line("one"), { piece: 0, row: 0 }, { piece: 0, row: 1 });
    output.save(open, line("screen"), { piece: 0, row: 1 });
    output.append(line("three"), { piece: 0, row: 2 }, { piece: 0, row: 3 });
    output.save(open, line("screen 2"), { piece: 0, row: 3 });
    assert.deepEqual(read(), ["one", "screen", "End", "\u{2026}", "three", "screen 2"]);
    output.save(open, line("next piece"), { piece: 1, row: 0 });
    assert.deepEqual(read().slice(4), ["three", "screen 2", "End", "\u{2026}", "next piece"]);

    const late: KeptOutput = fixture.open(texts, "s1");
    output.save(open, line("newer"), { piece: 1, row: 0 });
    late.save(open, line("late"), { piece: 0, row: 0 });
    assert.deepEqual(read().at(-1), "newer");
  });

  it("writes the last save of a shell that is gone as soon as it can, and nothing after it", () => {
    add(output, line("one"));
    fixture.settings.savedFailure = new Error("the database is busy");
    output.finish(line("last"), { piece: 0, row: 1 }, null);
    assert.deepEqual(read(), []);
    fixture.settings.savedFailure = null;
    texts.tryAgain();
    add(output, line("two"));
    put(output, open, line("two"));

    assert.deepEqual([read(), database.read("SELECT is_closed FROM screens")?.["is_closed"]], [["one", "last"], 1]);
  });

  it("removes the earlier shells' texts too when a program clears the terminal", () => {
    fixture.addShell("old", "Over");
    const older: KeptOutput = fixture.open(texts, "old");
    add(older, line("old"));
    put(older, open, line("old screen"));
    fixture.addShell("s2");
    const next: KeptOutput = fixture.open(texts, "s2");
    add(next, line("new"));

    next.clear(false);

    assert.deepEqual([read("s2"), read("old")], [[], []]);
  });

  it.each(["first", "last"])("removes the texts of both clears of two shells, and no text of a third, once they can be written, and shows none of them until then, when that of the older shell comes %s", when => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.addShell("s2");
    const next: KeptOutput = fixture.open(texts, "s2");
    put(next, open, line("two"));
    fixture.addShell("s3");
    put(fixture.open(texts, "s3"), open, line("three"));
    failAt("DELETE FROM");
    for (const cleared of when === "first" ? [output, next] : [next, output])
      cleared.clear(false);
    assert.deepEqual([["s1", "s2", "s3"].map(t => read(t)), ["s1", "s2", "s3"].map(t => texts.has(t))], [[["one", "screen"], ["two"], ["three"]], [false, false, true]]);

    failAt(null);
    texts.tryAgain();
    assert.deepEqual(["s1", "s2", "s3"].map(t => read(t)), [[], [], ["three"]]);
  });

  it.each(["before", "after"])("removes all from before the clear of a shell without a record, and nothing of the next one, when it comes %s that of the shell before it, which can't be written yet", when => {
    add(output, line("one"));
    put(output, open, line("screen"));
    const records: ShellRecords = new ShellRecords(database, texts.clears, new FakeModuleLog());
    const unkept: KeptOutput = texts.openUnkept("t1", false);
    failAt("DELETE FROM");
    for (const cleared of when === "before" ? [unkept, output] : [output, unkept])
      cleared.clear(false);
    add(output, line("between"));
    output.finish(line("between"), { piece: 0, row: 0 }, null);
    const { id } = records.begin("t1")!;
    const next: KeptOutput = fixture.open(texts, id);
    put(next, open, line("two"));
    assert.deepEqual([read(), texts.has("s1"), read(id)], [["one", "screen"], false, ["two"]]);

    failAt(null);
    texts.tryAgain();
    texts.tryAgain();
    assert.deepEqual([read(), read(id), fixture.content.includes("between"), texts.clears.isWaiting("t1")], [[], ["two"], false, false]);
  });

  it("gives no number below a clear that only its terminal knows, when that can't be read at first", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    for (let count: number = 0; count < 3; count++)
      texts.openUnkept("t1", false).clear(false);

    // The next run of the app.
    const next: KeptTexts = fixture.start();
    const records: ShellRecords = new ShellRecords(database, next.clears, new FakeModuleLog());
    assert.equal(records.list().length, 1);
    failAt("SELECT MAX((SELECT");
    assert.equal(records.begin("t1"), null);
    failAt(null);
    const { id, place } = records.begin("t1")!;
    const shell: KeptOutput = fixture.open(next, id);
    put(shell, open, line("two"));
    assert.deepEqual([read(), read(id), place.isBefore(next.clears.placeOf("t1"))], [[], ["two"], false]);
  });

  it.each(["while it still can't be read", "once it can be read", "after the next shell started"])("counts the clear of a shell whose number couldn't be read, and that of the one after it, %s", when => {
    add(output, line("one"));
    put(output, open, line("screen"));
    const records: ShellRecords = new ShellRecords(database, texts.clears, new FakeModuleLog());
    failAt("SELECT MAX((SELECT");
    const unkept: readonly KeptOutput[] = [texts.openUnkept("t1", false), texts.openUnkept("t1", false)];
    const clear = (): void => unkept.forEach(t => t.clear(false));
    if (when.startsWith("while")) {
      clear();
      assert.deepEqual([texts.has("s1"), texts.clears.isWaiting("t1")], [false, true]);
    }
    failAt(null);
    if (when.startsWith("once"))
      clear();
    const { id } = records.begin("t1")!;
    const next: KeptOutput = fixture.open(texts, id);
    put(next, open, line("two"));
    if (when.startsWith("after"))
      clear();
    texts.tryAgain();
    assert.deepEqual([read(), read(id), texts.clears.isWaiting("t1")], [[], ["two"], false]);
  });

  it.each(["first", "last"])("saves nothing that a shell printed between its own clear and that of the next one, when both wait, its last save comes later, and its clear comes %s", when => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.addShell("s2");
    const next: KeptOutput = fixture.open(texts, "s2");
    put(next, open, line("two"));
    failAt("DELETE FROM");
    if (when === "last")
      next.clear(false);
    output.clear(false);
    add(output, line("between"));
    output.finish(line("between"), { piece: 0, row: 0 }, null);
    if (when === "first")
      next.clear(false);
    put(next, open, line("after"));

    failAt(null);
    texts.tryAgain();
    put(next, open, line("after"));
    texts.tryAgain();
    assert.deepEqual([["s1", "s2"].map(t => read(t)), fixture.content.includes("between")], [[[], ["after"]], false]);
  });

  it("saves nothing that waited for room on the disk until the next shell cleared the terminal", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.addShell("s2");
    const next: KeptOutput = fixture.open(texts, "s2");
    fixture.room = false;
    add(output, line("late"));
    output.finish(line("late"), { piece: 0, row: 0 }, null);
    next.clear(false);
    fixture.room = true;
    texts.tryAgain();
    put(next, open, line("after"));

    assert.deepEqual(["s1", "s2"].map(t => read(t)), [[], ["after"]]);
  });

  it("writes nothing that the terminal had before the person's clear, whenever that save comes, and goes on after it", () => {
    add(output, line("one"));
    put(output, open, line("screen"));

    fixture.clear("s1", output);
    assert.deepEqual([read(), database.readAll("SELECT 1 FROM lines").length], [[], 0]);
    add(output, line("late"));
    put(output, open, line("late screen"));
    fixture.clear("s1", output);
    output.clear(true);
    add(output, line("between"));
    put(output, open, line("between"));
    assert.deepEqual([read(), database.readAll("SELECT 1 FROM screens").length], [[], 0]);

    output.clear(true);
    add(output, line("after"));
    put(output, open, line("after screen"));
    assert.deepEqual([read(), fixture.logged], [["after", "after screen"], []]);
  });

  it("writes nothing for a shell whose record is gone or that the person closed", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.removeAll();
    database.run("UPDATE shells SET is_closed = 1, text_id = 'closed' WHERE id = 's1'");
    add(output, line("two"));
    put(output, open, line("two"));
    output.expect("closed", 9);
    output.clear(true);
    add(output, line("three"));
    put(output, open, line("three"));
    const count = (): readonly number[] => ["lines", "screens"].map(t => database.readAll(`SELECT 1 FROM ${t}`).length);
    assert.deepEqual(count(), [0, 0]);
    database.run("DELETE FROM shells");
    put(output, open, line("four"));

    assert.deepEqual(count(), [0, 0]);
  });

  it("keeps the newest lines of one text up to its limit, and the last save's always", () => {
    const sized: string = line("0123456789");
    for (const [limit, kept] of [[sized.length * 3, ["1", "2", "3"]], [sized.length * 3 - 1, ["2", "3"]], [sized.length, ["3"]], [1, ["3"]]] as const) {
      fixture.removeAll();
      const limited: KeptTexts = fixture.start(limit);
      const own: KeptOutput = fixture.open(limited, "s1");
      for (const text of ["0", "1", "2", "3"]) {
        add(own, line(`${text}123456789`));
        put(own, open, String.empty);
      }
      assert.deepEqual(read().map(t => String(t).slice(0, 1)), kept, `limit ${limit}`);
    }
  });

  it("keeps no more lines waiting than one text may have", () => {
    const sized: string = line("0123456789");
    const own: KeptOutput = fixture.open(fixture.start(sized.length * 2), "s1");
    for (const text of ["0", "1", "2", "3"])
      add(own, line(`${text}123456789`));

    assert.equal((Reflect.get(own, "waiting") as readonly unknown[]).length, 2);
    put(own, open, String.empty);
    assert.deepEqual(read(), ["2123456789", "3123456789"]);
  });

  it("takes lines from the oldest open texts when all together are too long, never from one that waits to be shown, nor a text's last ones", () => {
    const sized: string = line("0123456789");
    for (const [limit, kept] of [[8, ["abc", "def", "gh"]], [7, ["bc", "def", "gh"]], [6, ["c", "def", "gh"]], [5, ["c", "def", "h"]], [1, ["c", "f", "h"]]] as const) {
      fixture.removeAll();
      database.run("DELETE FROM shells");
      // Each is the shell of a terminal of its own.
      for (const id of ["s1", "s2", "s3"])
        fixture.addShell(id, "Living", false, id);
      const limited: KeptTexts = fixture.start(undefined, sized.length * limit);
      const write = (own: KeptOutput, texts: string): void => {
        for (const text of texts) {
          add(own, line(`${text}123456789`));
          put(own, open, String.empty);
        }
      };
      write(fixture.open(limited, "s1"), "abc");
      const waits: KeptOutput = fixture.open(limited, "s2");
      write(waits, "def");
      waits.close();
      write(fixture.open(limited, "s3"), "gh");

      assert.deepEqual(["s1", "s2", "s3"].map(t => read(t).map(u => String(u).slice(0, 1)).join("")), kept, `limit ${limit}`);
    }
  });

  it("takes no lines from the text of another machine while a change of its setting waits, nor after one that wasn't saved until it's gone on with", () => {
    fixture.addShell("far", "Living", true, "t2");
    const limited: KeptTexts = fixture.start(undefined, line("0123456789").length * 2);
    const write = (own: KeptOutput, texts: string): void => {
      for (const text of texts) {
        add(own, line(`${text}123456789`));
        put(own, open, String.empty);
      }
    };
    const kept = (id: string): string => read(id).map(t => String(t).slice(0, 1)).join("");
    write(fixture.open(limited, "far"), "ab");
    fixture.settings.holdsSaves = true;
    fixture.wantsRemote = false;
    const near: KeptOutput = fixture.open(limited, "s1");
    write(near, "cd");
    assert.deepEqual([kept("far"), kept("s1")], ["ab", "d"]);

    fixture.settings.endSave("Failed");
    write(near, "e");
    assert.deepEqual([kept("far"), kept("s1")], ["ab", "e"]);
  });

  it("takes no lines from the text of another machine while the value its setting has is being saved again, and takes them after that", () => {
    fixture.addShell("far", "Living", true, "t2");
    const limited: KeptTexts = fixture.start(undefined, line("0123456789").length * 2);
    const write = (own: KeptOutput, texts: string): void => {
      for (const text of texts) {
        add(own, line(`${text}123456789`));
        put(own, open, String.empty);
      }
    };
    const kept = (): readonly string[] => ["far", "s1"].map(t => read(t).map(u => String(u).slice(0, 1)).join(""));
    write(fixture.open(limited, "far"), "ab");
    fixture.settings.holdsSaves = true;
    fixture.wantsRemote = true;
    const near: KeptOutput = fixture.open(limited, "s1");
    write(near, "cd");
    assert.deepEqual(kept(), ["ab", "d"]);

    fixture.settings.endSave();
    write(near, "e");
    assert.deepEqual(kept(), ["b", "e"]);
  });

  it("takes the screen of an ended shell before newer lines of another terminal, also where its own terminal saves more after them", () => {
    const sized: string = line("0123456789");
    fixture.addShell("old", "Over");
    fixture.addShell("s2", "Living", false, "t2");
    const old: KeptOutput = fixture.open(texts, "old");
    put(old, open, sized);
    old.close();
    const limited: KeptTexts = fixture.start(undefined, sized.length * 3);
    const other: KeptOutput = fixture.open(limited, "s2");
    for (const text of ["b", "c"]) {
      add(other, line(`${text}123456789`));
      put(other, open, String.empty);
    }
    const own: KeptOutput = fixture.open(limited, "s1");
    own.above = [limited.idOf("old")!];
    add(own, line("d123456789"));
    put(own, open, String.empty);

    assert.deepEqual(["old", "s2", "s1"].map(t => read(t)), [[], ["b123456789", "c123456789"], ["d123456789"]]);
  });

  it("goes on saving this computer's shells when what the settings say couldn't be read as the one for other machines changed", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.settings.savedFailure = new Error("the settings failed");
    fixture.wantsRemote = false;
    fixture.settings.savedFailure = null;
    add(output, line("two"));
    put(output, open, line("screen"));

    assert.deepEqual([read(), database.read("SELECT marks FROM shells WHERE id = 's1'")?.["marks"]], [["one", "two", "screen"], "[null,null]"]);
  });

  it("saves nothing more of a shell that was open as keeping was turned off, when the settings could be read only after that and the change wasn't saved", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.settings.holdsSaves = true;
    fixture.settings.savedFailure = new Error("the settings failed");
    fixture.wants = false;
    add(output, line("two"));
    put(output, open, line("two"));
    fixture.settings.endSave("Failed");
    fixture.settings.savedFailure = null;
    texts.tryAgain();
    add(output, line("three"));
    put(output, open, line("three"));

    assert.deepEqual([read(), database.read("SELECT marks FROM shells WHERE id = 's1'")?.["marks"]], [["one", "screen"], null]);
  });

  it("adds nothing while the disk is almost full, and keeps what is there", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.room = false;
    add(output, line("two"));
    put(output, open, line("full"));
    assert.deepEqual(read(), ["one", "screen"]);

    fixture.room = true;
    put(output, open, line("room"));
    assert.deepEqual(read(), ["one", "two", "room"]);
  });

  it("keeps nothing more of a shell that was open when keeping was turned off, also once it's on again, and all of one that starts then", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    failAt("DELETE FROM screens");
    fixture.wants = false;
    fixture.wants = true;
    add(output, line("two"));
    put(output, open, line("two"));
    assert.deepEqual([read(), texts.read("s1")], [["one", "screen"], null]);

    failAt(null);
    fixture.addShell("s2");
    const next: KeptOutput = fixture.open(texts, "s2");
    for (const own of [output, next, fixture.open(texts, "s1", true)]) {
      add(own, line("three"));
      put(own, open, line("screen"));
    }
    assert.deepEqual([read(), read("s2"), texts.has("s2")], [[], ["three", "screen"], true]);
  });

  describe.each([["this computer", false], ["another machine", true]] as const)("for a shell of %s", (_, isRemote) => {
    const keep = (wants: boolean): void => {
      if (isRemote)
        fixture.wantsRemote = wants;
      else
        fixture.wants = wants;
    };

    it.each(["another setting waits to be saved", "the settings can't be read"])("saves nothing that it printed while keeping was off, also once it's on, when it started while %s", when => {
      keep(false);
      fixture.addShell("s2", "Living", isRemote);
      if (when === "the settings can't be read")
        fixture.settings.savedFailure = new Error("no answer");
      fixture.settings.holdsSaves = true;
      fixture.settings.change("terminal.restoreTerminals", true);
      const next: KeptOutput = fixture.open(texts, "s2");
      add(next, line("one"));
      put(next, open, line("screen"));
      keep(true);
      fixture.settings.savedFailure = null;
      fixture.settings.endSave();
      fixture.settings.endSave();
      add(next, line("two"));
      put(next, open, line("screen"));

      assert.deepEqual([read("s2"), texts.has("s2")], [[], false]);
    });

    it("saves all of it when it started right after keeping was turned on, once that is saved", () => {
      keep(false);
      fixture.addShell("s2", "Living", isRemote);
      fixture.settings.holdsSaves = true;
      keep(true);
      const next: KeptOutput = fixture.open(texts, "s2");
      add(next, line("one"));
      put(next, open, line("screen"));
      assert.deepEqual(read("s2"), []);
      fixture.settings.endSave();
      put(next, open, line("screen"));

      assert.deepEqual(read("s2"), ["one", "screen"]);
    });
  });

  it("tries the last save of each shell that is gone once at a time while none can be written, and writes them all as soon as it can", () => {
    fixture.room = false;
    const ids: readonly string[] = ["s2", "s3", "s4", "s5", "s6"];
    for (const id of ids) {
      fixture.addShell(id, "Over");
      fixture.open(texts, id).finish(line(id), { piece: 0, row: 0 }, null);
    }
    fixture.asked = 0;
    texts.tryAgain();
    const asked: number = fixture.asked;
    put(output, open, line("screen"));
    assert.deepEqual([asked, fixture.asked - asked, read("s2")], [5, 6, []]);

    fixture.room = true;
    texts.tryAgain();
    assert.deepEqual(ids.map(t => read(t)), ids.map(t => [t]));
  });

  it("keeps what was saved, and nothing more, of a shell that was open as keeping was turned off, when that couldn't be saved", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.settings.holdsSaves = true;
    fixture.wants = false;
    fixture.addShell("s2");
    const meanwhile: KeptOutput = fixture.open(texts, "s2");
    add(output, line("two"));
    put(output, open, line("two"));
    assert.deepEqual([read(), texts.read("s1")], [["one", "screen"], null]);

    fixture.settings.endSave("Failed");
    fixture.addShell("s3");
    for (const own of [output, meanwhile, fixture.open(texts, "s3"), fixture.open(texts, "s1", true)]) {
      add(own, line("three"));
      put(own, open, line("four"));
    }
    assert.deepEqual([read(), texts.has("s1"), read("s2"), read("s3")], [["one", "screen"], true, [], ["three", "four"]]);
  });

  it.each([
    ["Saved", "Saved", []], ["Saved", "Failed", []], ["Failed", "Saved", ["one", "screen"]], ["Failed", "Failed", ["one", "screen"]], ["Lost", "Failed", []], ["Lost", "Saved", []]
  ] as const)("decides by what the disk has when off and on both wait: %s, then %s", (off, on, left) => {
    add(output, line("one"));
    put(output, open, line("screen"));
    output.close();
    fixture.settings.holdsSaves = true;
    fixture.wants = false;
    fixture.wants = true;
    assert.deepEqual(read(), ["one", "screen"]);
    fixture.settings.endSave(off);
    assert.deepEqual(read(), ["one", "screen"]);
    fixture.settings.endSave(on);

    assert.deepEqual([read(), texts.has("s1")], [left, left.length > 0]);
  });

  it("leaves the text when the setting gets the value it has, and when a save is told of twice", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    fixture.wants = true;
    fixture.settings.raiseSaved("terminal.keepOutput");
    fixture.settings.raiseSaved("terminal.keepOutput");

    put(output, open, line("more"));
    assert.deepEqual([read(), texts.has("s1")], [["one", "more"], true]);
  });

  it("saves later what it couldn't while the same value was being saved again", () => {
    let late: number = 0;
    output.follow(() => late++);
    fixture.settings.holdsSaves = true;
    fixture.settings.change("terminal.keepOutput", true);
    add(output, line("one"));
    put(output, open, line("screen"));
    assert.deepEqual([read(), late], [[], 0]);
    fixture.settings.endSave();
    put(output, open, line("screen"));

    assert.deepEqual([read(), late], [["one", "screen"], 1]);
  });

  it.each([true, false])("shows, keeps and removes nothing while what is saved can't be read after a save whose answer was lost, and then goes by the disk for the shells that start from then on, for keeping turned to %s", wants => {
    if (wants)
      fixture.wants = false;
    else {
      add(output, line("one"));
      put(output, open, line("screen"));
    }
    fixture.settings.holdsSaves = true;
    fixture.wants = wants;
    fixture.settings.savedFailure = new Error("the database is busy");
    fixture.settings.endSave("Lost");
    fixture.addShell("s2");
    // As the record of a shell that starts while nobody can say what counts.
    database.run("UPDATE shells SET marks = ? WHERE id = 's2'", texts.marksNow(false));
    const next: KeptOutput = fixture.open(texts, "s2");
    for (const own of [output, next]) {
      add(own, line("two"));
      put(own, open, line("two"));
    }
    assert.deepEqual([read("s2"), read(), texts.has("s1")], [[], wants ? [] : ["one", "screen"], false]);
    // A text that is there doesn't pass for one that is gone.
    if (!wants)
      assert.throws(() => texts.read("s1"), /the settings could not be read/u);

    fixture.settings.savedFailure = null;
    fixture.addShell("s3");
    const last: KeptOutput = fixture.open(texts, "s3");
    for (const own of [output, next, last]) {
      add(own, line("three"));
      put(own, open, line("screen"));
    }
    // Keeping was off in memory as the second one started, and nobody could say more.
    assert.deepEqual([read(), read("s2"), database.read("SELECT marks FROM shells WHERE id = 's2'")?.["marks"], read("s3")], [[], [], null, wants ? ["three", "screen"] : []]);
  });

  it("says in the records of the shells that were open as keeping was turned off that they aren't kept, as soon as that can be written, and keeps none of them until then", () => {
    fixture.addShell("s2");
    fixture.settings.holdsSaves = true;
    failAt("UPDATE shells SET marks");
    fixture.wants = false;
    fixture.settings.endSave("Failed");
    const marks = (): readonly unknown[] => [...database.readAll("SELECT marks FROM shells").map(t => t["marks"]), texts.marksNow(false)];
    assert.deepEqual([marks(), fixture.open(texts, "s1", true).marks], [["[null,null]", "[null,null]", null], null]);
    failAt(null);
    texts.tryAgain();

    assert.deepEqual([marks(), fixture.open(texts, "s1", true).marks, fixture.open(texts, "s2", true).marks], [[null, null, "[null,null]"], null, null]);
  });

  it("gives away for a terminal's size only what it showed above its shell and its own lines, the oldest first, with the screens of ended shells, and never its newest part", () => {
    const sized: string = line("0123456789");
    const write = (own: KeptOutput, lines: string, screen: string): void => {
      for (const text of lines)
        add(own, line(`${text}123456789`));
      if (lines !== "")
        put(own, open, screen === "" ? "" : line(`${screen}123456789`));
      else
        put(own, open, line(`${screen}123456789`));
    };
    const kept = (): string => ["a", "b", "c", "waits", "s9"].map(t => read(t).map(u => String(u).slice(0, 1)).join("")).join(" ");
    for (const [limit, left] of [[7, "12 3 45 xy 67"], [6, "2 3 45 xy 67"], [5, " 3 45 xy 67"], [4, "  45 xy 67"], [3, "  5 xy 67"], [2, "   xy 67"], [1, "   xy 7"]] as const)
      for (const isAll of [false, true]) {
        fixture.removeAll();
        database.run("DELETE FROM shells");
        for (const id of ["a", "b", "c", "waits", "s9"])
          fixture.addShell(id, id === "s9" ? "Living" : "Over");
        // The one that waits isn't shown above the shell, and counts only for all together.
        const limited: KeptTexts = isAll ? fixture.start(undefined, sized.length * (limit + 2)) : fixture.start(sized.length * limit);
        for (const [id, lines, screen] of [["a", "1", "2"], ["b", "", "3"], ["c", "4", "5"], ["waits", "x", "y"]] as const) {
          const own: KeptOutput = fixture.open(fixture.start(), id);
          write(own, lines, screen);
          own.close();
        }
        const own: KeptOutput = fixture.open(limited, "s9");
        own.above = ["c", "b", "a"].map(t => limited.idOf(t)!);
        write(own, "67", "");
        assert.equal(kept(), left, `limit ${limit}, for all: ${isAll}`);
      }
  });

  it("gives away nothing of a shell above that may still run after all, or that is another terminal's now", () => {
    const sized: string = line("0123456789");
    for (const change of ["state = 'Living'", "terminal_id = 't2'"]) {
      fixture.removeAll();
      database.run("DELETE FROM shells");
      fixture.addShell("a", "Over");
      fixture.addShell("s9");
      const limited: KeptTexts = fixture.start(sized.length, sized.length);
      const older: KeptOutput = fixture.open(limited, "a");
      add(older, line("0123456789"));
      put(older, open, "");
      older.close();
      database.run(`UPDATE shells SET ${change} WHERE id = 'a'`);
      const own: KeptOutput = fixture.open(limited, "s9");
      own.above = [limited.idOf("a")!];
      for (const text of ["1", "2"]) {
        add(own, line(`${text}123456789`));
        put(own, open, "");
      }
      assert.deepEqual([read("a"), read("s9")], [["0123456789"], ["2123456789"]], change);
    }
  });

  it("removes at the start what the settings no longer keep", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    failAt("DELETE FROM screens");
    fixture.wants = false;
    failAt(null);
    const emptied: number = database.emptied;

    fixture.start();

    assert.deepEqual([fixture.content, database.emptied], ["", emptied + 1]);
  });

  it("shows nothing of what the settings couldn't remove, also once they keep it again, and removes it as soon as it can", () => {
    fixture.addShell("far", "Over", true);
    const far: KeptOutput = fixture.open(texts, "far");
    for (const own of [far, output]) {
      add(own, line("old"));
      put(own, open, line("old"));
      own.close();
    }
    for (const setting of ["wantsRemote", "wants"] as const) {
      const ids: readonly string[] = setting === "wants" ? ["far", "s1"] : ["far"];
      failAt("DELETE FROM screens");
      fixture[setting] = false;
      fixture[setting] = true;
      failAt(null);

      assert.deepEqual(ids.map(t => [texts.read(t), texts.has(t)]), ids.map(() => [null, false]), setting);
      assert.equal(texts.has("s1"), setting === "wantsRemote");
      texts.tryAgain();
      assert.deepEqual(ids.map(t => read(t)), ids.map(() => []), setting);
    }
  });

  it("shows nothing of what a program cleared and couldn't be removed", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    failAt("DELETE FROM screens");
    output.clear(false);
    failAt(null);

    assert.deepEqual([texts.read("s1"), texts.has("s1"), read()], [null, false, ["one", "screen"]]);
    texts.tryAgain();
    assert.deepEqual(read(), []);
  });

  it.each(["as the app starts", "while it runs", "while it runs, at a second try"])("removes the text of another machine that no open terminal has once the settings don't keep it, %s", when => {
    for (const [id, isRemote] of [["far", true], ["near", false]] as const) {
      fixture.addShell(id, "Over", isRemote);
      const own: KeptOutput = fixture.open(texts, id);
      add(own, line(id));
      put(own, open, line(id));
      own.close();
    }
    fixture.wantsRemote = false;
    if (when === "as the app starts")
      fixture.start();
    else {
      failAt(when.endsWith("try") ? "DELETE FROM screens" : null);
      failAt(null);
      // It's shown to nobody, whether it could be removed or not.
      assert.equal(texts.read("far"), null);
      texts.tryAgain();
      fixture.wantsRemote = true;
    }

    assert.deepEqual([read("far"), read("near")], [[], ["near", "near"]]);
  });

  it("knows whether a shell has a text, and keeps none for a shell without a record or when that can't be read", () => {
    assert.equal(texts.has("s1"), false);
    add(output, line("one"));
    put(output, open, line("screen"));
    assert.deepEqual([texts.has("s1"), texts.has("s2"), texts.open({ id: "s2", terminalId: "t1", isRemote: false, place: new ClearPlace(9, 0) }).marks], [true, false, null]);

    failAt("SELECT");
    assert.deepEqual([texts.has("s1"), texts.open({ id: "s1", terminalId: "t1", isRemote: false, place: new ClearPlace(9, 0) }).marks, fixture.logged.length], [false, null, 1]);
  });

  it.each(["the next save, though there is nothing to save", "the last moment, as the terminal closes", "the save of another terminal"])("erases at %s what a program's clear couldn't", when => {
    fixture.addShell("old", "Over");
    database.run("UPDATE shells SET position = 0 WHERE id = 'old'");
    const older: KeptOutput = fixture.open(texts, "old");
    add(older, line("old"));
    put(older, open, line("old"));
    older.close();
    fixture.addShell("s2");
    const other: KeptOutput = fixture.open(texts, "s2");
    add(output, line("one"));
    put(output, open, line("screen"));
    output.close();
    const own: KeptOutput = fixture.open(texts, "s1");
    failAt("DELETE FROM screens");
    own.clear(false);
    put(own, open, String.empty);
    failAt(null);
    assert.deepEqual([read(), read("old")], [["one", "screen"], ["old", "old"]]);

    // Also where nothing may be added.
    fixture.room = false;
    if (when.startsWith("the next"))
      put(own, open, String.empty);
    else if (when.startsWith("the last"))
      own.close();
    else
      put(other, open, line("other"));
    assert.deepEqual([read(), read("old"), texts.clears.isWaiting("t1")], [[], [], false]);
  });

  it("erases again what a program's clear couldn't", () => {
    add(output, line("one"));
    put(output, open, line("screen"));
    failAt("DELETE FROM screens");
    output.clear(false);
    failAt(null);
    assert.deepEqual(read(), ["one", "screen"]);

    add(output, line("two"));
    put(output, open, line("after"));
    assert.deepEqual(read(), ["two", "after"]);
  });

  it("writes nothing under marks that aren't the ones saved now, nor while a change waits, and leaves what is there", () => {
    put(output, open, line("one"));
    const marks: string | null = fixture.read(false).marks;
    const save = (under: string | null): SaveResult => texts.save({
      text: { textId: output.currentId, place: new ClearPlace(1, 0), terminalId: "t1", isRemote: false, marks: under }, header: { ...open, savedAt: 1 }, lines: [], screen: line("two"), revision: 1, holds: "Screen", seen: null
    }, output);

    const other: SaveResult = save("[\"other\",null]");
    fixture.settings.holdsSaves = true;
    fixture.wants = true;

    assert.deepEqual([other, save(marks), read()], ["Off", "Late", ["one"]]);
  });

  it("gives what is kept of a shell whole, with what ran, and lets it be drawn only while its settings and its place still count", () => {
    add(output, whole("one"));
    put(output, { isClosed: false, isRunning: true, running: "make" }, whole("screen"));
    const text: KeptText = texts.read("s1")!;

    assert.deepEqual([text.records, text.header.running, text.header.isRunning, text.header.isClosed], [["one", "screen"].map(t => JSON.parse(whole(t))), "make", true, false]);
    assert.equal(output.mayDraw(text), true);
    failAt("SELECT cleared_number");
    assert.equal(output.mayDraw(text), false);
    failAt(null);
    fixture.wants = false;
    assert.equal(output.mayDraw(text), false);
    fixture.wants = true;
    assert.equal(output.mayDraw(text), false);
  });

  it("doesn't let a text be drawn whose terminal was cleared since, and counts a second clear right after it once", () => {
    put(output, open, whole("screen"));
    const text: KeptText = texts.read("s1")!;
    output.clear(false);
    const place: ClearPlace | null = texts.clears.placeOf("t1");
    output.clear(false);

    assert.deepEqual([output.mayDraw(text), texts.clears.placeOf("t1")], [false, place]);
  });

  it.each([true, false])("neither draws, gives back nor saves a text whose terminal is gone, and was cleared before that: %s", isCleared => {
    put(output, open, whole("screen"));
    const text: KeptText = texts.read("s1")!;
    if (isCleared)
      output.clear(false);
    database.run("DELETE FROM terminals");
    add(output, whole("late"));
    put(output, open, whole("late"));

    assert.deepEqual([output.mayDraw(text), texts.read("s1"), texts.has("s1"), read()], [false, null, false, isCleared ? [] : ["screen"]]);
  });

  it("goes on by itself when a save that came too early can be written and nobody waits to hear of it", () => {
    fixture.settings.holdsSaves = true;
    fixture.wants = true;
    put(output, open, line("one"));
    fixture.settings.endSave();
    assert.deepEqual(read(), []);
    put(output, open, line("one"));

    assert.deepEqual(read(), ["one"]);
  });

  it.each([["lines", "{\"line\":"], ["screens", "{\"line\":"], ["screens", "{\"marks\":1}\n"]])("doesn't take a damaged text for none, so that nobody writes over it (%#)", (table, records) => {
    add(output, line("one"));
    put(output, open, line("screen"));
    const textId: string = output.currentId;
    if (table === "lines")
      database.run("INSERT INTO lines (text_id, bytes, records) VALUES (?, 1, ?)", textId, records);
    else
      texts.save({ text: { textId, place: new ClearPlace(1, 0), terminalId: "t1", isRemote: false, marks: output.marks }, header: { ...open, savedAt: 1 }, lines: [], screen: records, revision: 1, holds: "Screen", seen: null }, output);

    assert.throws(() => texts.read("s1"));
    assert.equal(texts.has("s1"), true);
  });

  it("knows where the last save of a shell ended, and says that something is saved while nobody can tell", () => {
    assert.deepEqual([texts.isSaved("s1"), texts.readSeen("s1")], [false, null]);
    output.save(open, line("screen"), { piece: 0, row: 0 }, "mark");
    assert.deepEqual([texts.isSaved("s1"), texts.readSeen("s1")], [true, "mark"]);

    failAt("SELECT");
    assert.deepEqual([texts.isSaved("s2"), texts.readSeen("s1")], [true, null]);
  });

  it("tells each terminal whose output it is, and takes nothing that is empty", () => {
    output.append(String.empty, { piece: 0, row: 0 }, { piece: 0, row: 4 });
    put(output, open, String.empty);

    assert.deepEqual([output.terminalId, output.isRemote, read()], ["t1", false, []]);
  });
});
