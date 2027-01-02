/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { type RemovalReason, TextRemoval } from "../../src/services/text-removal.ts";
import { MemoryTerminalDatabase } from "../fixtures/memory-terminal-database.fixture.ts";

/** Two shells of two terminals, each with a text of its own name: a line above its screen. */
class TextsFixture {
  public readonly database: MemoryTerminalDatabase = new MemoryTerminalDatabase();

  public constructor() {
    for (const id of ["a", "b"]) {
      this.addShell(id);
      this.database.run("INSERT INTO lines (text_id, bytes, records) VALUES (?, 1, ?)", id, `line of ${id}`);
      this.database.run("INSERT INTO screens (text_id, revision, saved_at, is_closed, is_running, records) VALUES (?, 1, 1, 0, 0, ?)", id, `screen of ${id}`);
    }
  }

  /** Removes in a write of its own. */
  public remove(action: () => void): void {
    this.database.transaction(() => {
      action();
      return null;
    });
  }

  public addShell(id: string): void {
    this.database.run("INSERT INTO shells (id, terminal_id, host_key, clear_count, text_id, state, position) VALUES (?, ?, ?, 0, ?, 'Living', 1)", id, id, id, id);
  }

  public get content(): string {
    return JSON.stringify(["lines", "screens"].map(t => this.database.readAll(`SELECT * FROM ${t}`)));
  }
}

describe("TextRemoval", () => {
  it.each([
    ["DELETE FROM lines WHERE text_id = ?"],
    ["UPDATE lines SET records = '' WHERE text_id = ?"],
    ["INSERT OR REPLACE INTO lines (id, text_id, bytes, records) SELECT id, text_id, 0, '' FROM lines WHERE text_id = ?"],
    ["INSERT INTO lines (id, text_id, bytes, records) SELECT id, text_id, 0, '' FROM lines WHERE text_id = ? ON CONFLICT (id) DO UPDATE SET records = ''"],
    ["DELETE FROM screens WHERE text_id = ?"],
    ["UPDATE screens SET records = '' WHERE text_id = ?"],
    ["INSERT OR REPLACE INTO screens (text_id, revision, saved_at, is_closed, is_running, records) SELECT text_id, 9, 0, 0, 0, '' FROM screens WHERE text_id = ?"],
    ["INSERT INTO screens (text_id, revision, saved_at, is_closed, is_running, records) SELECT text_id, 9, 0, 0, 0, '' FROM screens WHERE text_id = ? ON CONFLICT (text_id) DO UPDATE SET records = ''"],
    ["DELETE FROM shells WHERE text_id = ?"],
    ["UPDATE shells SET text_id = 'another' WHERE text_id = ?"],
    ["INSERT OR REPLACE INTO shells (id, terminal_id, host_key, clear_count, text_id, state, position) SELECT id, terminal_id, host_key, 0, 'another', state, position FROM shells WHERE text_id = ?"]
  ])("lets nothing else remove a saved text, and takes back all that was written with it: %s", statement => {
    const fixture: TextsFixture = new TextsFixture();
    const [a, b]: readonly [string, string] = ["a", "b"];
    const { content } = fixture;

    // Alone, with another write before it, and with leave for another text.
    for (const before of [() => undefined, () => fixture.addShell("c"), () => void fixture.database.run("INSERT INTO removals (text_id, reason, last_line, has_screen) VALUES (?, 'Closed', NULL, 1)", b)])
      assert.throws(() => fixture.database.transaction(() => {
        before();
        fixture.database.run(statement, a);
        return null;
      }), /saved text may not be removed here/u);

    assert.equal(fixture.content, content);
    assert.deepEqual(fixture.database.readAll("SELECT id FROM shells ORDER BY id").map(t => t["id"]), ["a", "b"]);
    assert.deepEqual(fixture.database.readAll("SELECT * FROM removals"), []);
  });

  it("removes only what the reason is for, and leaves no leave behind", () => {
    const fixture: TextsFixture = new TextsFixture();
    const [a, b]: readonly [string, string] = ["a", "b"];
    const first: number = Number(fixture.database.read("SELECT MIN(id) AS id FROM lines WHERE text_id = ?", a)?.["id"]);
    const wordsOf = (): readonly boolean[] => ["line of a", "screen of a", "line of b", "screen of b"].map(t => fixture.content.includes(t));

    // The lines up to one place, and not the next one.
    fixture.database.run("INSERT INTO lines (text_id, bytes, records) VALUES (?, 1, 'newer line')", a);
    fixture.remove(() => TextRemoval.shorten(fixture.database, a, first - 1));
    assert.deepEqual([wordsOf(), fixture.content.includes("newer line")], [[true, true, true, true], true]);
    fixture.remove(() => TextRemoval.shorten(fixture.database, a, first));
    assert.deepEqual([wordsOf(), fixture.content.includes("newer line")], [[false, true, true, true], true]);

    // The screen alone, then all of a text.
    fixture.remove(() => TextRemoval.replace(fixture.database, a, () => void fixture.database.run("UPDATE screens SET records = 'next screen' WHERE text_id = ?", a)));
    assert.deepEqual([wordsOf(), fixture.content.includes("newer line"), fixture.content.includes("next screen")], [[false, false, true, true], true, true]);
    fixture.remove(() => TextRemoval.remove(fixture.database, "Cleared", [b]));
    assert.deepEqual(wordsOf(), [false, false, false, false]);
    assert.deepEqual(fixture.database.readAll("SELECT * FROM removals"), []);
  });

  it("removes nothing outside a transaction, and leaves no permission behind when a replacement fails", () => {
    const fixture: TextsFixture = new TextsFixture();
    const a: string = "a";
    const { content } = fixture;
    const error: Error = new Error("no");
    const fail = (): never => {
      fixture.database.run("UPDATE screens SET records = 'next screen' WHERE text_id = ?", a);
      throw error;
    };

    for (const remove of [() => TextRemoval.replace(fixture.database, a, fail), () => TextRemoval.shorten(fixture.database, a, 9), () => void TextRemoval.remove(fixture.database, "Closed", [a])])
      assert.throws(remove, /only inside a transaction/u);
    assert.throws(() => fixture.remove(() => TextRemoval.replace(fixture.database, a, fail)), error);

    assert.deepEqual([fixture.content, fixture.database.readAll("SELECT * FROM removals")], [content, []]);
    assert.throws(() => fixture.database.run("DELETE FROM screens WHERE text_id = ?", a), /saved text may not be removed here/u);
  });

  it("refuses to let a save take lines with leave for the screen only, or for fewer lines", () => {
    const fixture: TextsFixture = new TextsFixture();
    const a: string = "a";
    const { content } = fixture;
    const removeLines = (): void => void fixture.database.run("DELETE FROM lines WHERE text_id = ?", a);

    for (const [reason, lastLine, hasScreen] of [["Held", 0, 1], ["TooLong", 0, 0]] as const satisfies readonly (readonly [RemovalReason, number, number])[])
      assert.throws(() => fixture.database.transaction(() => {
        fixture.database.run("INSERT INTO removals (text_id, reason, last_line, has_screen) VALUES (?, ?, ?, ?)", a, reason, lastLine, hasScreen);
        removeLines();
        return null;
      }), /saved text may not be removed here/u);
    assert.throws(() => fixture.database.run("INSERT INTO removals (text_id, reason, last_line, has_screen) VALUES (?, 'Because', NULL, 1)", a), /CHECK constraint/u);

    assert.equal(fixture.content, content);
  });
});
