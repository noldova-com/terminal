/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";

import type { IJournalEntry } from "../../src/undo/interfaces/i-journal-entry.ts";
import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import { UndoHistory } from "../../src/undo/services/undo-history.ts";
import { PrivateFolder } from "../fixtures/private-folder.fixture.ts";
import { removedFilesIn } from "../fixtures/removed-files.fixture.ts";

const roots: string[] = [];
const journals: SnapshotJournal[] = [];

class Runs {
  public readonly root: string;
  public readonly work: string;
  public readonly history: string;

  private constructor(root: string) {
    this.root = root;
    this.work = path.join(root, "work");
    this.history = path.join(root, "history");
  }

  public static async createAsync(files: Readonly<Record<string, string>>): Promise<Runs> {
    const root: string = await realpath(await mkdtemp(path.join(tmpdir(), "terminal-history-")));
    roots.push(root);
    const runs: Runs = new Runs(root);
    await mkdir(runs.work);
    for (const [name, content] of Object.entries(files))
      await writeFile(runs.pathOf(name), content);
    return runs;
  }

  /** The app started anew: the working copies are gone, the history is there. */
  public async startAsync(limit: number | null = null): Promise<SnapshotJournal> {
    const store: string = path.join(this.root, "store");
    await rm(store, { recursive: true, force: true });
    const journal: SnapshotJournal = new SnapshotJournal(store, process.platform, removedFilesIn(this.root), undefined, undefined, undefined, undefined, undefined,
      new UndoHistory(this.history, () => limit, undefined, () => PrivateFolder.makeAsync(this.history)));
    journals.push(journal);
    await journal.openAsync();
    return journal;
  }

  public async recordAsync(journal: SnapshotJournal, command: () => Promise<unknown>, label: string = "a command", isHidden: boolean = false): Promise<IJournalEntry> {
    await journal.prepareAsync(this.work);
    const id: string = await journal.beginAsync("s1", this.work, label, Date.now() - 60_000, Date.now(), isHidden);
    await command();
    return journal.endAsync(id);
  }

  public pathOf(name: string): string {
    return path.join(this.work, name);
  }

  public async readAsync(name: string): Promise<string | null> {
    return readFile(this.pathOf(name), "utf8").catch(() => null);
  }

  /** Changes a command's entry on the disk, as another version or a crash would have left it. */
  public async changeEntryAsync(id: string, change: (entry: Record<string, unknown>) => void): Promise<void> {
    const file: string = path.join(this.history, `${id}.json`);
    const entry: Record<string, unknown> = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    change(entry);
    await writeFile(file, JSON.stringify(entry));
  }

  /** A history file by its end, such as ".json". */
  public async namesAsync(end: string): Promise<readonly string[]> {
    return (await readdir(this.history)).filter(t => t.endsWith(end));
  }
}

afterEach(async () => {
  for (const journal of journals.splice(0))
    await journal.closeAsync();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe("Undo after a restart", () => {
  it("lists the commands with their tab and changes, shows what they changed, and undoes them, the newest first", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a", "b.txt": "b" });
    PrivateFolder.passOnRead(runs.root);
    const last: SnapshotJournal = await runs.startAsync();
    const first: IJournalEntry = await runs.recordAsync(last, async () => {
      await writeFile(runs.pathOf("a.txt"), "a2");
      await rm(runs.pathOf("b.txt"));
      await writeFile(runs.pathOf("c.txt"), "c");
    });
    const second: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "a3"));
    PrivateFolder.assertPrivate(...(await readdir(runs.history)).map(t => path.join(runs.history, t)));
    await last.closeAsync();

    const journal: SnapshotJournal = await runs.startAsync();
    const listed: readonly IJournalEntry[] = await journal.listAsync();
    const contents = await journal.contentsAsync(first.id, runs.pathOf("a.txt"), 50);
    const tooEarly = await journal.undoAsync(first.id, first.endedAt);
    const undone: readonly boolean[] = [(await journal.undoAsync(second.id, second.endedAt)).undone, (await journal.undoAsync(first.id, first.endedAt)).undone];

    assert.deepEqual(listed.map(t => ({ ...t })), [second, first].map(t => ({ ...t })));
    assert.deepEqual([contents?.before?.toString("utf8"), contents?.after?.toString("utf8"), tooEarly.refusal], ["a", "a2", "NewerEntry"]);
    assert.deepEqual([undone, await runs.readAsync("a.txt"), await runs.readAsync("b.txt"), await runs.readAsync("c.txt")], [[true, true], "a", "b", null]);
    assert.deepEqual((await (await runs.startAsync()).listAsync()).map(t => t.state), ["Undone", "Undone"]);
  });

  it("refuses, writing nothing, when a file changed while the app was closed", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a", "b.txt": "b" });
    const entry: IJournalEntry = await runs.recordAsync(await runs.startAsync(), async () => {
      await writeFile(runs.pathOf("a.txt"), "a2");
      await writeFile(runs.pathOf("b.txt"), "b2");
    });
    await writeFile(runs.pathOf("b.txt"), "b9");

    const result = await (await runs.startAsync()).undoAsync(entry.id, entry.endedAt);

    assert.deepEqual([result.refusal, result.paths, await runs.readAsync("a.txt"), await runs.readAsync("b.txt")], ["Stale", [runs.pathOf("b.txt")], "a2", "b9"]);
  });

  it("keeps what it can't understand, lists and undoes only what is newer, and removes what no entry names", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a" });
    const last: SnapshotJournal = await runs.startAsync();
    const cut: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "a2"));
    const outside: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "a3"));
    const whole: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "a4"));
    const cutFile: string = path.join(runs.history, `${cut.id}.json`);
    await writeFile(cutFile, (await readFile(cutFile, "utf8")).slice(0, 40));
    const outsideFile: string = path.join(runs.history, `${outside.id}.json`);
    await writeFile(outsideFile, (await readFile(outsideFile, "utf8")).replace('"changes":[{"path":"a.txt"', '"changes":[{"path":"../a.txt"'));
    await writeFile(path.join(runs.history, "11111111-1111-4111-8111-111111111111.pack"), "left by a crash");

    const journal: SnapshotJournal = await runs.startAsync();
    const listed: readonly IJournalEntry[] = await journal.listAsync();
    const blocked = await journal.undoAsync(whole.id, whole.endedAt);
    const old: Date = new Date(Date.parse(whole.startedAt) - 1_000);
    for (const file of [cutFile, outsideFile])
      await utimes(file, old, old);
    const newer = await (await runs.startAsync()).undoAsync(whole.id, whole.endedAt);

    assert.deepEqual([listed.map(t => t.id), blocked.refusal, newer.undone, await runs.readAsync("a.txt")], [[whole.id], "Unread", true, "a3"]);
    for (const end of [".json", ".pack"])
      assert.deepEqual([...await runs.namesAsync(end)].sort(), [cut, outside, whole].map(t => t.id + end).sort());
  });

  it("forgets the oldest over the size and those over two weeks old, and says so of a newest one that is too large", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a".repeat(1_000) });
    const last: SnapshotJournal = await runs.startAsync(5_000);
    const first: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "b".repeat(1_000)));
    const second: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "c".repeat(1_000)));
    const third: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "d".repeat(1_000)));
    const kept: readonly string[] = (await last.listAsync()).map(t => t.id);
    const large: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "e".repeat(9_000)));
    const oldFile: string = path.join(runs.history, `${large.id}.json`);
    const packs: readonly string[] = await runs.namesAsync(".pack");

    assert.deepEqual([first.state, kept], ["Undoable", [third.id, second.id]]);
    assert.deepEqual([large.state, large.reasons, packs.includes(`${large.id}.pack`)], ["NotUndoable", ["NotKept"], false]);
    assert.deepEqual(await readFile(oldFile, "utf8").catch(() => null), null);
  });

  it("forgets on the next start what is older than two weeks", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a" });
    const entry: IJournalEntry = await runs.recordAsync(await runs.startAsync(), () => writeFile(runs.pathOf("a.txt"), "a2"));
    const file: string = path.join(runs.history, `${entry.id}.json`);
    await writeFile(file, (await readFile(file, "utf8")).replace(entry.endedAt!, new Date(Date.now() - 15 * 86_400_000).toISOString()));

    assert.deepEqual([(await (await runs.startAsync()).listAsync()).length, await runs.namesAsync(".pack")], [0, []]);
  });

  it("writes no text of a command typed with a space before it, and nothing for a command that changed nothing", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a" });
    const last: SnapshotJournal = await runs.startAsync();
    await runs.recordAsync(last, () => Promise.resolve());
    const hidden: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "a2"), "hidden words", true);
    await last.nameAsync(hidden.id, "hidden words");

    assert.deepEqual(await runs.namesAsync(".json"), [`${hidden.id}.json`]);
    assert.ok(!(await readFile(path.join(runs.history, `${hidden.id}.json`), "utf8")).includes("hidden words"));
    assert.equal((await (await runs.startAsync()).listAsync())[0]?.label, "");
  });

  it("writes nothing into another folder that has the path now, nor for a command kept before folders were told apart, not even to end an undo that was cut off", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a", "b.txt": "b" });
    const last: SnapshotJournal = await runs.startAsync();
    const first: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("b.txt"), "b2"));
    const second: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "a2"));
    await last.closeAsync();
    await runs.changeEntryAsync(first.id, t => delete t["place"]);
    const left: string = `.noldova-undo-${second.id}-0`;
    await runs.changeEntryAsync(second.id, t => t["isUndoing"] = true);
    await rename(runs.work, `${runs.work}-moved`);
    await mkdir(runs.work);
    await writeFile(runs.pathOf("a.txt"), "a2");
    await writeFile(runs.pathOf(left), "a file of this name");

    const elsewhere: SnapshotJournal = await runs.startAsync();
    const refused = await elsewhere.undoAsync(second.id, second.endedAt);
    await elsewhere.closeAsync();
    const untouched: readonly (string | null)[] = [await runs.readAsync("a.txt"), await runs.readAsync(left)];
    await rename(runs.work, `${runs.work}-other`);
    await rename(`${runs.work}-moved`, runs.work);
    const back: SnapshotJournal = await runs.startAsync();
    const undone = await back.undoAsync(second.id, second.endedAt);
    const unknown = await back.undoAsync(first.id, first.endedAt);

    assert.deepEqual([refused.refusal, untouched], ["OtherFolder", ["a2", "a file of this name"]]);
    assert.deepEqual([undone.undone, unknown.refusal, await runs.readAsync("a.txt"), await runs.readAsync("b.txt")], [true, "OtherFolder", "a", "b2"]);
  });

  it("brings a file back on the next start that an undo which was cut off had moved aside", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a" });
    const last: SnapshotJournal = await runs.startAsync();
    const entry: IJournalEntry = await runs.recordAsync(last, () => writeFile(runs.pathOf("a.txt"), "a2"));
    await last.closeAsync();
    await runs.changeEntryAsync(entry.id, t => t["isUndoing"] = true);
    await rename(runs.pathOf("a.txt"), runs.pathOf(`kept-by-undo-${entry.id.slice(0, 8)}-0-a.txt`));
    await writeFile(runs.pathOf(`.noldova-undo-${entry.id}-0`), "a");

    const journal: SnapshotJournal = await runs.startAsync();

    assert.deepEqual([await runs.readAsync("a.txt"), await readdir(runs.work)], ["a2", ["a.txt"]]);
    assert.equal((await journal.undoAsync(entry.id, entry.endedAt)).undone, true);
  });

  it("knows a folder by another path to it, so the newer command there is undone first", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a" });
    const journal: SnapshotJournal = await runs.startAsync();
    const first: IJournalEntry = await runs.recordAsync(journal, () => writeFile(runs.pathOf("a.txt"), "a2"));
    const alias: string = path.join(runs.root, "alias");
    await symlink(runs.work, alias, "junction");
    await journal.prepareAsync(alias);
    const token: string = await journal.beginAsync("s2", alias, "another", Date.now() - 60_000);
    await writeFile(runs.pathOf("a.txt"), "a3");
    const second: IJournalEntry = await journal.endAsync(token);

    const refused = await journal.undoAsync(first.id, first.endedAt);
    const undone = await Promise.all([journal.undoAsync(second.id, second.endedAt), journal.undoAsync(first.id, first.endedAt)]);

    assert.deepEqual([refused.refusal, undone.map(t => t.undone), await runs.readAsync("a.txt")], ["NewerEntry", [true, true], "a"]);
  });

  it("can't undo a command during which the folder was replaced, and can undo the next one there", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a" });
    const journal: SnapshotJournal = await runs.startAsync();

    const replaced: IJournalEntry = await runs.recordAsync(journal, async () => {
      await rename(runs.work, `${runs.work}-moved`);
      await mkdir(runs.work);
      await writeFile(runs.pathOf("a.txt"), "other");
    });
    const next: IJournalEntry = await runs.recordAsync(journal, () => writeFile(runs.pathOf("a.txt"), "other 2"));
    const undone = await journal.undoAsync(next.id, next.endedAt);

    assert.deepEqual([replaced.state, replaced.reasons], ["NotUndoable", ["EventsLost"]]);
    assert.deepEqual([undone.undone, await runs.readAsync("a.txt")], [true, "other"]);
  });

  it("removes everything when the history is cleared", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a" });
    await runs.recordAsync(await runs.startAsync(), () => writeFile(runs.pathOf("a.txt"), "a2"));

    await (await runs.startAsync()).clearAsync();

    assert.deepEqual([await runs.namesAsync(".json"), await runs.namesAsync(".pack")], [[], []]);
  });

  it("undoes what a .gitignore names once the setting is off, but never what is in node_modules, and leaves that out again once it's on", async () => {
    const runs: Runs = await Runs.createAsync({ ".gitignore": "out.txt\n", "out.txt": "o" });
    let follows: boolean = false;
    const journal: SnapshotJournal = new SnapshotJournal(path.join(runs.root, "store"), process.platform, removedFilesIn(runs.root), undefined, undefined, undefined,
      undefined, undefined, new UndoHistory(runs.history), () => follows);
    journals.push(journal);
    const covered: IJournalEntry = await runs.recordAsync(journal, () => writeFile(runs.pathOf("out.txt"), "o2"));
    await journal.undoAsync(covered.id, covered.endedAt);
    const left: string | null = await runs.readAsync("out.txt");
    const modules: IJournalEntry = await runs.recordAsync(journal, async () => {
      await mkdir(runs.pathOf("node_modules"));
      await writeFile(runs.pathOf("node_modules/x.js"), "x");
    });
    follows = true;
    await journal.leaveAsync(runs.work);
    const again: IJournalEntry = await runs.recordAsync(journal, () => writeFile(runs.pathOf("out.txt"), "o3"));

    assert.deepEqual([covered.state, covered.changes.map(t => t.path), left], ["Undoable", [runs.pathOf("out.txt")], "o"]);
    assert.deepEqual([modules.reasons, again.reasons, again.changes], [["IgnoredFiles"], ["IgnoredFiles"], []]);
  });

  it("still sees the first changes of a command that starts while the folder is being caught up", async () => {
    const runs: Runs = await Runs.createAsync({ "a.txt": "a" });
    const journal: SnapshotJournal = await runs.startAsync();
    await journal.prepareAsync(runs.work);

    const caughtUp: Promise<void> = journal.catchUpAsync(runs.work);
    await new Promise<void>(resolve => setImmediate(resolve));
    const begun: Promise<string> = journal.beginAsync("s1", runs.work, "a command", Date.now() - 60_000);
    await writeFile(runs.pathOf("a.txt"), "a2");
    await utimes(runs.pathOf("a.txt"), new Date(), new Date());
    await caughtUp;
    const entry: IJournalEntry = await journal.endAsync(await begun);

    assert.deepEqual(entry.changes.map(t => t.path), [runs.pathOf("a.txt")]);
  });
});
