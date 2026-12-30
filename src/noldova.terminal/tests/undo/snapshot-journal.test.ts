/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { removedFilesIn } from "../fixtures/removed-files.fixture.ts";
import { UnwritableFolder } from "../fixtures/unwritable-folder.fixture.ts";
import "@noldova/context.core";

import assert from "node:assert/strict";
import type { FSWatcher, WatchListener } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, type MockInstance, vi } from "vitest";

import { RecordingNotFoundException } from "../../src/exceptions/recording-not-found.exception.ts";
import { EntryState } from "../../src/undo/enums/entry-state.ts";
import { NotUndoableReason } from "../../src/undo/enums/not-undoable-reason.ts";
import { UndoRefusal } from "../../src/undo/enums/undo-refusal.ts";
import type { IJournalEntry } from "../../src/undo/interfaces/i-journal-entry.ts";
import type { IUndoResult } from "../../src/undo/interfaces/i-undo-result.ts";
import { BaselineEntry } from "../../src/undo/models/baseline-entry.ts";
import type { PathContents } from "../../src/undo/models/path-contents.ts";
import type { SnapshotOmissions } from "../../src/undo/models/snapshot-omissions.ts";
import { FileCloner } from "../../src/undo/services/file-cloner.ts";
import { FolderWatcher } from "../../src/undo/services/folder-watcher.ts";
import { SnapshotBlobs } from "../../src/undo/services/snapshot-blobs.ts";
import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import type { OpenWatches } from "../fixtures/open-watches.fixture.ts";

const steps: OpenWatches = await vi.hoisted(async (): Promise<OpenWatches> => new (await import("../fixtures/open-watches.fixture.ts")).OpenWatches());

vi.mock("node:fs", async importOriginal => {
  const actual: typeof import("node:fs") = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    watch: (folder: string, options: { recursive: boolean }, listener: WatchListener<string>): FSWatcher => {
      const watcher: FSWatcher = actual.watch(folder, options, listener);
      steps.listeners.set(folder, listener);
      steps.open.add(folder);
      const close: () => void = watcher.close.bind(watcher);
      watcher.close = (): void => {
        steps.open.delete(folder);
        close();
      };
      return watcher;
    }
  };
});

const roots: string[] = [];
const journals: SnapshotJournal[] = [];

class Workspace {
  public readonly folder: string;
  public readonly journal: SnapshotJournal;
  public readonly seen: IJournalEntry[] = [];

  private constructor(folder: string, journal: SnapshotJournal) {
    this.folder = folder;
    this.journal = journal;
    journal.onChanged(t => this.seen.push(t));
  }

  public static async createAsync(files: Readonly<Record<string, string>>, maximumFiles?: number, maximumFileBytes?: bigint, entriesPerFolder?: number,
    maximumFolderBytes?: number, platform: NodeJS.Platform = process.platform): Promise<Workspace> {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-journal-"));
    roots.push(root);
    const folder: string = path.join(root, "work");
    await mkdir(folder, { recursive: true });
    const journal: SnapshotJournal = new SnapshotJournal(path.join(root, "store"), platform, removedFilesIn(root), maximumFiles, maximumFileBytes, entriesPerFolder,
      maximumFolderBytes, undefined, undefined, undefined, new FileCloner("win32"));
    journals.push(journal);
    const workspace: Workspace = new Workspace(folder, journal);
    for (const [name, content] of Object.entries(files))
      await workspace.writeAsync(name, content);
    return workspace;
  }

  public pathOf(name: string): string {
    return path.join(this.folder, ...name.split("/"));
  }

  public async writeAsync(name: string, content: string): Promise<void> {
    await mkdir(path.dirname(this.pathOf(name)), { recursive: true });
    await writeFile(this.pathOf(name), content);
  }

  public async readAsync(name: string): Promise<string | null> {
    return readFile(this.pathOf(name), "utf8").catch(() => null);
  }

  public async recordAsync(command: (workspace: Workspace) => Promise<void>, folder: string = this.folder, enteredAt: number = Date.now()): Promise<IJournalEntry> {
    const token: string = await this.journal.beginAsync("terminal", folder, "a command", enteredAt);
    await command(this);
    return this.journal.endAsync(token);
  }

  public async packBytesAsync(): Promise<number> {
    const store: string = path.join(path.dirname(this.folder), "store");
    let bytes: number = 0;
    for (const folder of await readdir(store))
      for (const pack of await readdir(path.join(store, folder)))
        bytes += (await stat(path.join(store, folder, pack))).size;
    return bytes;
  }

  public async writeDatedAsync(name: string, content: string, modifiedAt: number): Promise<void> {
    await this.writeAsync(name, content);
    await utimes(this.pathOf(name), new Date(modifiedAt), new Date(modifiedAt));
  }

  public async sidesAsync(id: string, name: string): Promise<string | null> {
    const contents: PathContents | null = await this.journal.contentsAsync(id, this.pathOf(name), 50);
    return Object.isNull(contents) ? null
      : `${contents.before?.toString("utf8") ?? "none"} > ${contents.after?.toString("utf8") ?? "none"}${contents.isTooLarge ? ", too large" : ""}`;
  }

  public dropEvents(): void {
    const listener: WatchListener<string> | undefined = steps.listeners.get(this.folder);
    assert.ok(listener);
    listener("change", null);
  }
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const journal of journals.splice(0))
    await journal.closeAsync();
  steps.clear();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe("SnapshotJournal", () => {
  it("records what a command created, changed and deleted, and undoes it", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "b.txt": "b", "c/c.txt": "c" });
    await workspace.journal.prepareAsync(workspace.folder);

    const entry: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("a.txt", "a");
      await t.writeAsync("b.txt", "b2");
      await rm(t.pathOf("c"), { recursive: true });
    });
    const result: IUndoResult = await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "");

    assert.deepEqual([entry.state, entry.reasons, entry.folders, entry.label, entry.source], [EntryState.Undoable, [], [workspace.folder], "a command", "terminal"]);
    assert.deepEqual(entry.changes.map(t => [t.change, t.path, t.from]), [
      ["Created", workspace.pathOf("a.txt"), null], ["Modified", workspace.pathOf("b.txt"), null], ["Deleted", workspace.pathOf("c/c.txt"), null]
    ]);
    assert.deepEqual([result.undone, result.refusal, result.paths], [true, null, entry.changes.map(t => t.path)]);
    assert.deepEqual([await workspace.readAsync("a.txt"), await workspace.readAsync("b.txt"), await workspace.readAsync("c/c.txt")], [null, "b", "c"]);
    assert.deepEqual(workspace.seen.map(t => t.state), [EntryState.Recording, EntryState.Undoable, EntryState.Undone]);
    assert.deepEqual((await workspace.journal.listAsync()).map(t => t.state), [EntryState.Undone]);
  });

  it("records a command that only made a file read-only, and its undo makes it writable again", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await workspace.journal.prepareAsync(workspace.folder);
    const before: number = (await stat(workspace.pathOf("a.txt"))).mode;

    const entry: IJournalEntry = await workspace.recordAsync(t => chmod(t.pathOf("a.txt"), 0o444));
    const readOnly: number = (await stat(workspace.pathOf("a.txt"))).mode;
    const result: IUndoResult = await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "");

    assert.deepEqual([entry.state, entry.changes.map(t => [t.change, t.path])], [EntryState.Undoable, [["Modified", workspace.pathOf("a.txt")]]]);
    assert.deepEqual([readOnly & 0o222, result.undone, (await stat(workspace.pathOf("a.txt"))).mode, await workspace.readAsync("a.txt")], [0, true, before, "a"]);
  });

  it("can't undo a command in a folder with more folders than it watches, and builds no snapshot of it", async () => {
    vi.spyOn(FolderWatcher.prototype, "isTooLarge", "get").mockReturnValue(true);
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await workspace.journal.prepareAsync(workspace.folder);

    const entry: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a2"));

    assert.deepEqual([entry.state, entry.reasons], [EntryState.NotUndoable, [NotUndoableReason.FolderTooLarge]]);
  });

  it("can't undo a command that began before the folder's snapshot was ready, in a folder over the file limit, or in one it can't watch", async () => {
    const early: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const large: Workspace = await Workspace.createAsync({ "1": "1", "2": "2", "3": "3" }, 2);
    await large.journal.prepareAsync(large.folder);

    const notReady: IJournalEntry = await early.recordAsync(t => t.writeAsync("a.txt", "a2"));
    const tooLarge: IJournalEntry = await large.recordAsync(t => t.writeAsync("1", "one"));
    const unwatched: IJournalEntry = await early.recordAsync(async () => undefined, path.join(early.folder, "missing"));

    assert.deepEqual([notReady.state, notReady.reasons], [EntryState.NotUndoable, [NotUndoableReason.SnapshotNotReady]]);
    assert.deepEqual([tooLarge.reasons, unwatched.reasons], [[NotUndoableReason.FolderTooLarge], [NotUndoableReason.EventsLost]]);
    assert.equal((await large.journal.undoAsync(tooLarge.id, tooLarge.endedAt ?? "")).refusal, UndoRefusal.NotUndoable);
  });

  it("can't undo a command that touched skipped or too-large files, or whose events were lost during it or before it, and rebuilds its snapshot after a loss", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" }, 100, 1024n);
    await workspace.journal.prepareAsync(workspace.folder);

    const skipped: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("node_modules/x.js", "x");
      await t.writeAsync("big.bin", "b".repeat(2048));
    });
    const lost: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("a.txt", "a2");
      t.dropEvents();
    });
    const rebuilding: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a3"));
    await workspace.journal.prepareAsync(workspace.folder);
    const after: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a4"));
    workspace.dropEvents();
    const lostWhileIdle: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a5"));

    assert.deepEqual([[...skipped.reasons].sort(), lost.reasons, rebuilding.reasons], [
      [NotUndoableReason.FileTooLarge, NotUndoableReason.IgnoredFiles], [NotUndoableReason.EventsLost], [NotUndoableReason.SnapshotNotReady]
    ]);
    assert.deepEqual([after.state, after.changes.map(t => t.path)], [EntryState.Undoable, [workspace.pathOf("a.txt")]]);
    assert.deepEqual(lostWhileIdle.reasons, [NotUndoableReason.SnapshotNotReady]);
  });

  it("can't undo a command that wrote while another command ran in the same folder or one inside it", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "src/a.txt": "a" });
    await workspace.journal.prepareAsync(workspace.folder);
    await workspace.journal.prepareAsync(workspace.pathOf("src"));

    const outer: string = await workspace.journal.beginAsync("terminal", workspace.folder, "outer", Date.now());
    const inner: string = await workspace.journal.beginAsync("terminal", workspace.pathOf("src"), "inner", Date.now());
    await workspace.writeAsync("src/a.txt", "a2");
    const innerEntry: IJournalEntry = await workspace.journal.endAsync(inner);
    const outerEntry: IJournalEntry = await workspace.journal.endAsync(outer);
    const later: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("src/a.txt", "a3"));

    assert.deepEqual([innerEntry.reasons, outerEntry.reasons, later.reasons], [[NotUndoableReason.OtherShellWrote], [NotUndoableReason.OtherShellWrote], []]);
  });

  it("refuses to undo a command that can't be undone, and leaves every file as it is", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "src/a.txt": "a", "b.txt": "b" });
    await workspace.journal.prepareAsync(workspace.folder);
    await workspace.journal.prepareAsync(workspace.pathOf("src"));
    const outer: string = await workspace.journal.beginAsync("terminal", workspace.folder, "outer", Date.now());
    const inner: string = await workspace.journal.beginAsync("terminal", workspace.pathOf("src"), "inner", Date.now());
    await workspace.writeAsync("src/a.txt", "a2");
    await workspace.writeAsync("src/c.txt", "c");
    await rm(workspace.pathOf("b.txt"));
    const innerEntry: IJournalEntry = await workspace.journal.endAsync(inner);
    const outerEntry: IJournalEntry = await workspace.journal.endAsync(outer);

    const refused: (UndoRefusal | null)[] = [];
    for (const entry of [innerEntry, outerEntry])
      refused.push((await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "")).refusal);

    assert.deepEqual([innerEntry.state, outerEntry.state, refused], [EntryState.NotUndoable, EntryState.NotUndoable, [UndoRefusal.NotUndoable, UndoRefusal.NotUndoable]]);
    assert.deepEqual([await workspace.readAsync("src/a.txt"), await workspace.readAsync("src/c.txt"), await workspace.readAsync("b.txt")], ["a2", "c", null]);
  });

  it("lists every file a command changed while another shell's command began and ended in the same folder", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b", "c.txt": "c" });
    await workspace.journal.prepareAsync(workspace.folder);

    const first: string = await workspace.journal.beginAsync("terminal", workspace.folder, "first", Date.now() - 60_000);
    await workspace.writeDatedAsync("a.txt", "a2", Date.now() - 30_000);
    const second: string = await workspace.journal.beginAsync("terminal", workspace.folder, "second", Date.now());
    await workspace.writeAsync("b.txt", "b2");
    const secondEntry: IJournalEntry = await workspace.journal.endAsync(second);
    await workspace.writeAsync("c.txt", "c2");
    const firstEntry: IJournalEntry = await workspace.journal.endAsync(first);

    assert.deepEqual([firstEntry.changes.map(t => t.path), firstEntry.reasons], [["a.txt", "b.txt", "c.txt"].map(t => workspace.pathOf(t)),
      [NotUndoableReason.OtherShellWrote]]);
    assert.deepEqual([secondEntry.changes.map(t => t.path), [...secondEntry.reasons].sort()], [[workspace.pathOf("b.txt")],
      [NotUndoableReason.ChangedJustBefore, NotUndoableReason.OtherShellWrote]]);
  });

  it("can't undo a command when a file changed before its Enter and after the folder last caught up, since the change may be another program's", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b", "c.txt": "c" });
    await workspace.journal.prepareAsync(workspace.folder);

    // The folder catches up by itself soon after a change, so its timer stands still until each Enter.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let justBefore: IJournalEntry;
    let deletedJustBefore: IJournalEntry;
    try {
      await workspace.writeDatedAsync("a.txt", "a2 by another program", Date.now() - 60_000);
      justBefore = await workspace.recordAsync(t => t.writeAsync("b.txt", "b2"));
      await rm(workspace.pathOf("c.txt"));
      // A deletion is dated by its folder.
      await utimes(workspace.folder, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
      deletedJustBefore = await workspace.recordAsync(t => t.writeAsync("b.txt", "b2 again"));
    }
    finally {
      vi.useRealTimers();
    }
    await workspace.writeAsync("a.txt", "a3 by another program");
    await workspace.journal.catchUpAsync(workspace.folder);
    const atPrompt: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("b.txt", "b3"));
    const bytes: number = await workspace.packBytesAsync();
    await workspace.writeAsync("a.txt", "a4 by another program");
    await vi.waitFor(async () => assert.ok(await workspace.packBytesAsync() > bytes), { timeout: 5_000 });
    // The content is stored a moment before the catch-up ends, and a command must not start between them.
    await workspace.journal.catchUpAsync(workspace.folder);
    const whileIdle: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("b.txt", "b4"));
    const during: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("b.txt", "b5");
      await t.journal.catchUpAsync(t.folder);
    });

    assert.deepEqual([justBefore.state, justBefore.reasons], [EntryState.NotUndoable, [NotUndoableReason.ChangedJustBefore]]);
    assert.deepEqual(deletedJustBefore.reasons, [NotUndoableReason.ChangedJustBefore]);
    assert.deepEqual([atPrompt.reasons, whileIdle.reasons, during.reasons], [[], [], []]);
    assert.deepEqual([atPrompt, whileIdle, during].map(t => t.changes.map(c => c.path)), [[workspace.pathOf("b.txt")], [workspace.pathOf("b.txt")], [workspace.pathOf("b.txt")]]);
  });

  it("sees a same-size rewrite that keeps the file's modified time, as two quick writes get on a coarse clock, and undoes it", async () => {
    const at: number = Date.now();
    const workspace: Workspace = await Workspace.createAsync({});
    await workspace.writeDatedAsync("b.txt", "b4", at);
    await workspace.journal.prepareAsync(workspace.folder);

    const rewritten: IJournalEntry = await workspace.recordAsync(t => t.writeDatedAsync("b.txt", "b5", at));
    const undone: IUndoResult = await workspace.journal.undoAsync(rewritten.id, rewritten.endedAt ?? "");

    assert.deepEqual([rewritten.state, rewritten.changes.map(t => t.path)], [EntryState.Undoable, [workspace.pathOf("b.txt")]]);
    assert.deepEqual([undone.undone, await workspace.readAsync("b.txt")], [true, "b4"]);
  });

  it("refuses to undo a command whose file another program rewrote since to the same size and modified time, and leaves it", async () => {
    const at: number = Date.now();
    const workspace: Workspace = await Workspace.createAsync({});
    await workspace.writeDatedAsync("b.txt", "b4", at);
    await workspace.journal.prepareAsync(workspace.folder);
    const rewritten: IJournalEntry = await workspace.recordAsync(t => t.writeDatedAsync("b.txt", "b5", at));
    await workspace.writeDatedAsync("b.txt", "b6", at);

    const result: IUndoResult = await workspace.journal.undoAsync(rewritten.id, rewritten.endedAt ?? "");

    assert.deepEqual([result.refusal, result.paths, await workspace.readAsync("b.txt")], [UndoRefusal.Stale, [workspace.pathOf("b.txt")], "b6"]);
  });

  it("trusts the fingerprint of a file kept well after its last write, reading none of it, when a write leaves the fingerprint as it was", async () => {
    const old: number = Date.now() - 60_000;
    const workspace: Workspace = await Workspace.createAsync({});
    await workspace.writeDatedAsync("a.txt", "a", old);
    await workspace.journal.prepareAsync(workspace.folder);
    const holds: MockInstance<SnapshotBlobs["holdsAsync"]> = vi.spyOn(SnapshotBlobs.prototype, "holdsAsync");

    const entry: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeDatedAsync("a.txt", "a", old);
      await t.writeAsync("b.txt", "b");
      await t.journal.catchUpAsync(t.folder);
    });

    assert.deepEqual([entry.changes.map(t => t.path), holds.mock.calls.map(t => t[1])], [[workspace.pathOf("b.txt")], []]);
  });

  it("reads a file kept just after its last write once it is unchanged well after that, and then trusts its fingerprint", async () => {
    const at: number = Date.now();
    const workspace: Workspace = await Workspace.createAsync({});
    await workspace.writeDatedAsync("b.txt", "b4", at);
    await workspace.journal.prepareAsync(workspace.folder);
    vi.spyOn(BaselineEntry, "nowNs").mockReturnValue(BigInt(at + 60_000) * 1_000_000n);
    const holds: MockInstance<SnapshotBlobs["holdsAsync"]> = vi.spyOn(SnapshotBlobs.prototype, "holdsAsync");

    const entries: IJournalEntry[] = [];
    for (let index: number = 0; index < 2; index++)
      entries.push(await workspace.recordAsync(t => t.writeDatedAsync("b.txt", "b4", at)));

    assert.deepEqual([entries.map(t => t.changes), holds.mock.calls.map(t => t[1])], [[[], []], [workspace.pathOf("b.txt")]]);
  });

  it("counts a same-size rewrite that keeps the file's modified time as a change when its kept copy can't be read", async () => {
    const at: number = Date.now();
    const workspace: Workspace = await Workspace.createAsync({});
    await workspace.writeDatedAsync("b.txt", "b4", at);
    await workspace.journal.prepareAsync(workspace.folder);
    vi.spyOn(SnapshotBlobs.prototype, "readAsync").mockRejectedValueOnce(new Error("EIO: i/o error, read"));

    const rewritten: IJournalEntry = await workspace.recordAsync(t => t.writeDatedAsync("b.txt", "b5", at));

    assert.deepEqual(rewritten.changes.map(t => t.path), [workspace.pathOf("b.txt")]);
  });

  it("counts a change dated after Enter as the command's, even one seen before its start mark, and undoes it", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b", "c.txt": "c" });
    await workspace.journal.prepareAsync(workspace.folder);
    const enteredAt: number = Date.now();
    for (const [name, content] of Object.entries({ "a.txt": "a2", "b.txt": "b2", "n.txt": "n" }))
      await workspace.writeDatedAsync(name, content, enteredAt + 60_000);

    const entry: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("b.txt", "b3");
      await rm(t.pathOf("n.txt"));
    }, workspace.folder, enteredAt);
    const result: IUndoResult = await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "");

    assert.deepEqual([entry.state, entry.reasons], [EntryState.Undoable, []]);
    assert.deepEqual(entry.changes.map(t => [t.change, t.path]), [["Modified", workspace.pathOf("a.txt")], ["Modified", workspace.pathOf("b.txt")]]);
    assert.equal(result.undone, true);
    assert.deepEqual([await workspace.readAsync("a.txt"), await workspace.readAsync("b.txt"), await workspace.readAsync("c.txt"), await workspace.readAsync("n.txt")],
      ["a", "b", "c", null]);
  });

  it("skips what the folder's .gitignore ignores but lists a folder it doesn't, whatever its name, and reads the rules again when they change", async () => {
    const workspace: Workspace = await Workspace.createAsync({ ".gitignore": "out/\n", "build/icon.png": "i", "out/old.js": "o" });
    await workspace.journal.prepareAsync(workspace.folder);

    const both: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("build/icon.png", "i2");
      await t.writeAsync("out/new.js", "n");
    });
    const tracked: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("build/icon.png", "i3"));
    const rules: IJournalEntry = await workspace.recordAsync(t => t.writeAsync(".gitignore", "out/\nbuild/\n"));
    await workspace.journal.prepareAsync(workspace.folder);
    const ignored: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("build/icon.png", "i4"));

    assert.deepEqual([both.changes.map(t => t.path), both.reasons], [[workspace.pathOf("build/icon.png")], [NotUndoableReason.IgnoredFiles]]);
    assert.deepEqual([tracked.state, tracked.changes.map(t => t.path)], [EntryState.Undoable, [workspace.pathOf("build/icon.png")]]);
    assert.deepEqual([rules.reasons, ignored.changes, ignored.reasons], [[NotUndoableReason.EventsLost], [], [NotUndoableReason.IgnoredFiles]]);
  });

  it("sees a write inside node_modules when it watches folder by folder, as on Linux, so the command can't be undone", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "node_modules/x/i.js": "x" }, undefined, undefined, undefined, undefined, "linux");
    await workspace.journal.prepareAsync(workspace.folder);

    const entry: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("node_modules/x/i.js", "x2"));

    assert.deepEqual([entry.state, entry.changes, entry.reasons], [EntryState.NotUndoable, [], [NotUndoableReason.IgnoredFiles]]);
  });

  it("stops watching a folder too large to keep, and one no shell is in: drops its snapshot, and still undoes its commands and records new ones when a shell comes back", async () => {
    const tooLarge: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" }, 1);
    await tooLarge.journal.prepareAsync(tooLarge.folder);
    const large: IJournalEntry = await tooLarge.recordAsync(t => t.writeAsync("a.txt", "a2"));
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" });
    const empty: string = path.join(path.dirname(workspace.folder), "empty");
    await mkdir(empty);
    await workspace.journal.prepareAsync(empty);
    await workspace.journal.prepareAsync(workspace.folder);
    const entry: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a2"));
    const watchedBefore: readonly boolean[] = [steps.open.has(empty), steps.open.has(workspace.folder)];
    const bytesBefore: number = await workspace.packBytesAsync();

    await workspace.journal.leaveAsync(empty);
    await workspace.journal.leaveAsync(workspace.folder);
    const watchedAfter: readonly boolean[] = [steps.open.has(empty), steps.open.has(workspace.folder)];
    const bytesAfter: number = await workspace.packBytesAsync();
    const contents: PathContents | null = await workspace.journal.contentsAsync(entry.id, workspace.pathOf("a.txt"), 50);
    await workspace.journal.prepareAsync(workspace.folder);
    const undone: IUndoResult = await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "");
    const later: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("b.txt", "b2"));

    assert.deepEqual([large.reasons, steps.open.has(tooLarge.folder)], [[NotUndoableReason.FolderTooLarge], false]);
    assert.deepEqual([watchedBefore, bytesBefore, watchedAfter, bytesAfter], [[true, true], 4, [false, false], 0]);
    assert.deepEqual([contents?.before?.toString("utf8"), contents?.after?.toString("utf8"), undone.undone, await workspace.readAsync("a.txt")], ["a", "a2", true, "a"]);
    assert.deepEqual([later.state, later.changes.map(t => t.path), steps.open.has(workspace.folder)], [EntryState.Undoable, [workspace.pathOf("b.txt")], true]);
  });

  it("still undoes the folder's earlier commands once its snapshot is rebuilt, but not one recording across the rebuild", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" });
    await workspace.journal.prepareAsync(workspace.folder);
    const earlier: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a2"));
    const token: string = await workspace.journal.beginAsync("terminal", workspace.folder, "a command", Date.now());
    await workspace.writeAsync("b.txt", "b2");

    await workspace.recordAsync(async t => {
      await t.writeAsync("c.txt", "c");
      t.dropEvents();
    });
    await workspace.journal.prepareAsync(workspace.folder);
    const across: IJournalEntry = await workspace.journal.endAsync(token);
    const listed: readonly IJournalEntry[] = await workspace.journal.listAsync();
    const undone: IUndoResult = await workspace.journal.undoAsync(earlier.id, earlier.endedAt ?? "");

    assert.equal(earlier.state, EntryState.Undoable);
    assert.deepEqual([listed.find(t => t.id === earlier.id)?.reasons, workspace.seen.filter(t => t.id === earlier.id).map(t => t.state), across.reasons],
      [[], [EntryState.Recording, EntryState.Undoable, EntryState.Undone], [NotUndoableReason.EventsLost]]);
    assert.deepEqual([await workspace.sidesAsync(earlier.id, "a.txt"), undone.undone, await workspace.readAsync("a.txt")], ["a > a2", true, "a"]);
  });

  it("undoes only its own command's files when the watcher's flush before it finds events lost, and refuses when one of them changed meanwhile", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await workspace.journal.prepareAsync(workspace.folder);
    const entry: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a2"));
    await workspace.writeAsync("b.txt", "b");
    workspace.dropEvents();

    await workspace.writeAsync("a.txt", "a3");
    workspace.dropEvents();
    const stale: IUndoResult = await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "");
    const left: string | null = await workspace.readAsync("a.txt");
    await workspace.writeAsync("a.txt", "a2");
    workspace.dropEvents();
    const undone: IUndoResult = await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "");

    assert.deepEqual([stale.undone, stale.refusal, left], [false, UndoRefusal.Stale, "a3"]);
    assert.deepEqual([undone.undone, undone.refusal, await workspace.readAsync("a.txt"), await workspace.readAsync("b.txt")], [true, null, "a", "b"]);
  });

  it("gives what a changed file held before and after the command, after its undo or when it can't be undone too, and nothing for a file too large to show", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "c.txt": "c", "big.txt": "b".repeat(100) });
    await workspace.journal.prepareAsync(workspace.folder);
    const entry: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("a.txt", "a2");
      await t.writeAsync("n.txt", "n");
      await rm(t.pathOf("c.txt"));
      await t.writeAsync("big.txt", "B".repeat(100));
    });

    const seen: readonly (string | null)[] = [await workspace.sidesAsync(entry.id, "a.txt"), await workspace.sidesAsync(entry.id, "n.txt"),
      await workspace.sidesAsync(entry.id, "c.txt"), await workspace.sidesAsync(entry.id, "big.txt"), await workspace.sidesAsync(entry.id, "unchanged.txt")];
    const unknown: string | null = await workspace.sidesAsync("unknown", "a.txt");
    await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "");
    const undone: string | null = await workspace.sidesAsync(entry.id, "a.txt");
    const notUndoable: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("a.txt", "a3");
      await t.writeAsync("node_modules/x.js", "x");
    });
    const kept: PathContents | null = await workspace.journal.contentsAsync(notUndoable.id, workspace.pathOf("a.txt"), 50);

    assert.deepEqual(seen, ["a > a2", "none > n", "c > none", "none > none, too large", null]);
    assert.deepEqual([unknown, undone], [null, "a > a2"]);
    assert.deepEqual([notUndoable.state, kept?.before?.toString("utf8"), kept?.after?.toString("utf8")], [EntryState.NotUndoable, "a", "a3"]);
  });

  it("lists a file too large to keep among the changes without its contents, and names it, a changed link and an unreadable file apart", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" }, 100, 1024n);
    await workspace.journal.prepareAsync(workspace.folder);
    const entry: IJournalEntry = await workspace.recordAsync(async t => {
      await t.writeAsync("big.bin", "b".repeat(2048));
      await t.writeAsync("a.txt", "a2");
      await symlink(t.folder, t.pathOf("link"), "junction");
    });

    const omissions: SnapshotOmissions | null = workspace.journal.omissionsOf(entry.id);
    const contents: PathContents | null = await workspace.journal.contentsAsync(entry.id, workspace.pathOf("big.bin"), 1_000_000);
    const kept: PathContents | null = await workspace.journal.contentsAsync(entry.id, workspace.pathOf("a.txt"), 1_000_000);

    assert.deepEqual([[...entry.reasons].sort(), entry.changes.map(t => `${t.change} ${t.path}`)], [[NotUndoableReason.FileTooLarge, NotUndoableReason.Links],
      [`Modified ${workspace.pathOf("a.txt")}`, `Created ${workspace.pathOf("big.bin")}`]]);
    assert.deepEqual([omissions?.tooLargeChanges.map(t => t.path), omissions?.linkPaths, omissions?.unreadablePaths], [[workspace.pathOf("big.bin")],
      [workspace.pathOf("link")], []]);
    assert.deepEqual([contents?.isTooLarge, contents?.before, kept?.before?.toString("utf8"), workspace.journal.omissionsOf("unknown")], [true, null, "a", null]);
  });

  it("tries a folder's snapshot again after it failed to start", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const store: string = path.join(path.dirname(workspace.folder), "store");
    await writeFile(store, "not a folder");

    await assert.rejects(workspace.journal.prepareAsync(workspace.folder));
    await rm(store);
    await workspace.journal.prepareAsync(workspace.folder);
    const entry: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a2"));

    assert.equal(entry.state, EntryState.Undoable);
  });

  it("refuses to undo an unknown, recording, undone or older entry, one read before a newer write, and one whose files changed or can't be written", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" });
    await workspace.journal.prepareAsync(workspace.folder);
    const first: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a2"));
    const second: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("b.txt", "b2"));
    const recording: string = await workspace.journal.beginAsync("terminal", workspace.folder, "running", Date.now());
    const whileRecording: IUndoResult = await workspace.journal.undoAsync(recording, "");
    await workspace.journal.endAsync(recording);

    const refusals: readonly (UndoRefusal | null)[] = [
      (await workspace.journal.undoAsync("unknown", "")).refusal,
      whileRecording.refusal,
      (await workspace.journal.undoAsync(first.id, first.endedAt ?? "")).refusal,
      (await workspace.journal.undoAsync(second.id, "an older reading")).refusal
    ];

    assert.deepEqual(refusals, [UndoRefusal.Unknown, UndoRefusal.Recording, UndoRefusal.NewerEntry, UndoRefusal.NewerEntry]);
  });

  it("refuses to undo an entry twice, one whose files changed since, and one whose files can't be written", async context => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b", "c.txt": "c" });
    await workspace.journal.prepareAsync(workspace.folder);
    const undone: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "a2"));
    await workspace.journal.undoAsync(undone.id, undone.endedAt ?? "");
    const twice: IUndoResult = await workspace.journal.undoAsync(undone.id, undone.endedAt ?? "");
    const stale: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("b.txt", "b2"));
    await workspace.writeAsync("b.txt", "b3 later");
    const staleResult: IUndoResult = await workspace.journal.undoAsync(stale.id, stale.endedAt ?? "");
    await workspace.writeAsync("b.txt", "b2");
    assert.deepEqual([twice.refusal, staleResult.refusal, staleResult.paths], [UndoRefusal.AlreadyUndone, UndoRefusal.Stale, [workspace.pathOf("b.txt")]]);
    // On Windows the undo's mark must fit in the recorded folder, so there only a folder in it is closed.
    const closed: string = process.platform === "win32" ? "sub" : "";
    const blocked: Workspace = await Workspace.createAsync({ [path.posix.join(closed, "c.txt")]: "c" });
    await blocked.journal.prepareAsync(blocked.folder);
    const deleted: IJournalEntry = await blocked.recordAsync(t => rm(t.pathOf(path.posix.join(closed, "c.txt"))));
    context.skip(!await UnwritableFolder.closeAsync(path.join(blocked.folder, closed)), "This account writes past access rules.");

    const unwritable: IUndoResult = await blocked.journal.undoAsync(deleted.id, deleted.endedAt ?? "");
    await UnwritableFolder.openAsync(path.join(blocked.folder, closed));

    assert.deepEqual([unwritable.refusal, unwritable.paths], [UndoRefusal.Unwritable, [blocked.pathOf(path.posix.join(closed, "c.txt"))]]);
  });

  it("keeps the newest entries of a folder up to its cap, stops telling a removed listener, and refuses to end an unknown recording", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" }, 100, 1024n, 2);
    await workspace.journal.prepareAsync(workspace.folder);
    const told: IJournalEntry[] = [];
    const stop: () => void = workspace.journal.onChanged(t => told.push(t));

    for (const round of [1, 2, 3])
      await workspace.recordAsync(t => t.writeAsync("a.txt", `a${round}`));
    stop();
    await workspace.recordAsync(t => t.writeAsync("a.txt", "a4"));

    assert.deepEqual([(await workspace.journal.listAsync()).length, told.length], [2, 7]);
    await assert.rejects(workspace.journal.endAsync("unknown"), RecordingNotFoundException);
  });

  it("drops the pack contents no entry needs once entries fall off, keeping it within twice what the kept entries and the folder hold, and still undoes the ones kept", async () => {
    const size: number = 4_000;
    const entriesKept: number = 2;
    const letters: readonly string[] = ["b", "c", "d", "e", "f", "g"];
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a".repeat(size) }, 100, 1_000_000n, entriesKept);
    await workspace.journal.prepareAsync(workspace.folder);

    for (const letter of letters)
      await workspace.recordAsync(t => t.writeAsync("a.txt", letter.repeat(size)));
    const [newest] = await workspace.journal.listAsync();
    assert.ok(newest);
    const bytes: number = await workspace.packBytesAsync();
    const result: IUndoResult = await workspace.journal.undoAsync(newest.id, newest.endedAt ?? "");

    assert.ok(bytes <= 2 * (entriesKept + 1) * size && bytes < (letters.length + 1) * size, `the pack holds ${bytes} bytes`);
    assert.deepEqual([result.refusal, result.undone, await workspace.readAsync("a.txt")], [null, true, "f".repeat(size)]);
  });

  it("keeps a folder's kept contents under its cap, without its earlier commands: undoes a large command, but not one too large for its working copy, and in a folder over it undoes the smaller files and names the others", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a".repeat(4_000) }, 100, 1_000_000n, 50, 10_000);
    const large: Workspace = await Workspace.createAsync({ "a.txt": "a".repeat(6_000), "b.txt": "b".repeat(6_001) }, 100, 1_000_000n, 50, 10_000);
    await workspace.journal.prepareAsync(workspace.folder);
    await large.journal.prepareAsync(large.folder);

    const first: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "b".repeat(4_000)));
    const second: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("a.txt", "c".repeat(4_000)));
    const kept: readonly string[] = (await workspace.journal.listAsync()).map(t => t.id);
    const largeCommand: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("big.bin", "d".repeat(7_000)));
    const overPack: IJournalEntry = await workspace.recordAsync(t => t.writeAsync("huge.bin", "e".repeat(21_000)));
    const smaller: IJournalEntry = await large.recordAsync(t => t.writeAsync("a.txt", "z"));
    const larger: IJournalEntry = await large.recordAsync(t => t.writeAsync("b.txt", "z"));

    assert.deepEqual([first.state, second.state, kept], [EntryState.Undoable, EntryState.Undoable, [second.id, first.id]]);
    assert.deepEqual([largeCommand.reasons, overPack.reasons, smaller.reasons, larger.reasons], [
      [], [NotUndoableReason.UnreadableFiles, NotUndoableReason.FolderTooLarge], [], [NotUndoableReason.FileTooLarge]
    ]);
    assert.deepEqual(larger.changes.map(t => t.path), [large.pathOf("b.txt")]);
  });
});
