/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import { removedFilesIn } from "../fixtures/removed-files.fixture.ts";
import "@noldova/context.core";

import assert from "node:assert/strict";
import { appendFile, chmod, link, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, vi } from "vitest";

import { EntryState } from "../../src/undo/enums/entry-state.ts";
import type { IJournalEntry } from "../../src/undo/interfaces/i-journal-entry.ts";
import type { JournalRecord } from "../../src/undo/models/journal-record.ts";
import { FileFingerprint } from "../../src/undo/models/file-fingerprint.ts";
import { FileCloner } from "../../src/undo/services/file-cloner.ts";
import { SnapshotBlobs } from "../../src/undo/services/snapshot-blobs.ts";
import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import { UndoHistory } from "../../src/undo/services/undo-history.ts";

/** The free bytes the history is told of; null for the disk's own. */
const room: { bytes: number | null } = vi.hoisted((): { bytes: number | null } => ({ bytes: null }));

vi.mock("node:fs/promises", async importOriginal => {
  const actual: typeof import("node:fs/promises") = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, statfs: async (folder: string) => room.bytes === null ? await actual.statfs(folder) : { bavail: room.bytes, bsize: 1 } };
});

const canClone: boolean = await new FileCloner().canCloneAsync(tmpdir(), tmpdir());
/** Over the 100 bytes that a file may have in the pack of these tests. */
const long: string = "a long line\n".repeat(20);

class Workspace {
  private static readonly all: Workspace[] = [];
  public readonly root: string;
  public readonly folder: string;
  public journal: SnapshotJournal;

  private constructor(root: string) {
    this.root = root;
    this.folder = path.join(root, "work");
    this.journal = this.newJournal();
    Workspace.all.push(this);
  }

  public static async createAsync(files: Readonly<Record<string, string>>): Promise<Workspace> {
    const made: Workspace = new Workspace(await mkdtemp(path.join(tmpdir(), "terminal-clone-")));
    for (const [name, content] of Object.entries(files)) {
      await mkdir(path.dirname(made.pathOf(name)), { recursive: true });
      await writeFile(made.pathOf(name), content);
    }
    return made;
  }

  public static async endAsync(): Promise<void> {
    for (const { journal, root } of Workspace.all.splice(0)) {
      await journal.closeAsync();
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }

  /** As after a restart of the app. */
  public async restartAsync(): Promise<void> {
    await this.journal.closeAsync();
    await rm(path.join(this.root, "store"), { recursive: true, force: true });
    this.journal = this.newJournal();
    await this.journal.openAsync();
  }

  public pathOf(name: string): string {
    return path.join(this.folder, ...name.split("/"));
  }

  public async readAsync(name: string): Promise<string | null> {
    return readFile(this.pathOf(name), "utf8").catch(() => null);
  }

  public async recordAsync(command: () => Promise<void>): Promise<IJournalEntry> {
    await this.journal.lookedAsync(this.folder);
    const token: string = await this.journal.beginAsync("terminal", this.folder, "a command", Date.now());
    await command();
    return this.journal.endAsync(token);
  }

  public async undoAsync(entry: IJournalEntry): Promise<void> {
    assert.equal(entry.state, EntryState.Undoable, entry.reasons.join());
    assert.equal((await this.journal.undoAsync(entry.id, entry.endedAt ?? "")).undone, true);
  }

  public async filesOfHistoryAsync(): Promise<readonly string[]> {
    return (await readdir(path.join(this.root, "store-history"))).filter(t => t.endsWith(".file"));
  }

  public async filesOfStoreAsync(): Promise<readonly string[]> {
    const names: readonly string[] = await readdir(path.join(this.root, "store"), { recursive: true });
    const found: string[] = [];
    for (const name of names)
      if (!name.endsWith(".pack") && (await stat(path.join(this.root, "store", name))).isFile())
        found.push(name);
    return found;
  }

  private newJournal(): SnapshotJournal {
    return new SnapshotJournal(path.join(this.root, "store"), process.platform, removedFilesIn(this.root), undefined, 100n, undefined, 1_000);
  }
}

describe.skipIf(process.platform === "win32")("FileCloner with a link in place of the file", () => {
  it("copies nothing of the file a link leads to that came in place of the file, alone or with others", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b", "private.txt": "p", "alone/x": "", "group/x": "" });
    const [a, b]: readonly string[] = ["a.txt", "b.txt"].map(t => workspace.pathOf(t));
    const [of, other] = [FileFingerprint.fromStats(await lstat(a!, { bigint: true })), FileFingerprint.fromStats(await lstat(b!, { bigint: true }))];
    await rm(a!);
    await symlink(workspace.pathOf("private.txt"), a!);
    const cloner: FileCloner = new FileCloner();

    await cloner.copyOnlyAsync(a!, of, workspace.pathOf("alone/a.txt")).catch(() => undefined);
    await cloner.cloneIntoAsync(new Map<string, FileFingerprint>([[a!, of], [b!, other]]), workspace.pathOf("group"));
    const copies: readonly boolean[] = await Promise.all(["alone/a.txt", `group/${cloner.nameOf(a!, of)}`].map(t => lstat(workspace.pathOf(t)).then(u => u.isFile(), () => false)));

    assert.deepEqual([copies, await workspace.readAsync(`group/${cloner.nameOf(b!, other)}`)], [[false, false], canClone ? "b" : null]);
    assert.equal(await cloner.isOfAsync(workspace.pathOf(`group/${cloner.nameOf(b!, other)}`), other).catch(() => false), canClone);
    assert.deepEqual(await Promise.all(["alone/a.txt", `group/${cloner.nameOf(a!, of)}`].map(t => cloner.isOfAsync(workspace.pathOf(t), of).catch(() => false))), [false, false]);
  });

  it("copies nothing from another folder that came in place of the file's, though the file there has the same size and time", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "sub/a.txt": "mine", "outside/a.txt": "ours", "alone/x": "", "group/x": "" });
    const [source, other]: readonly string[] = ["sub/a.txt", "outside/a.txt"].map(t => workspace.pathOf(t));
    for (const file of [source!, other!])
      await utimes(file, 1_700_000_000, 1_700_000_000);
    const of: FileFingerprint = FileFingerprint.fromStats(await lstat(source!, { bigint: true }));
    await rename(workspace.pathOf("sub"), workspace.pathOf("moved"));
    await symlink(workspace.pathOf("outside"), workspace.pathOf("sub"));
    const cloner: FileCloner = new FileCloner();

    await cloner.copyOnlyAsync(source!, of, workspace.pathOf("alone/a.txt")).catch(() => undefined);
    await cloner.cloneIntoAsync(new Map<string, FileFingerprint>([[source!, of]]), workspace.pathOf("group"));
    const copies: readonly (string | null)[] = await Promise.all(["alone/a.txt", `group/${cloner.nameOf(source!, of)}`].map(t => workspace.readAsync(t)));

    assert.equal(copies.includes("ours"), false);
    if (process.platform === "darwin" && canClone)
      assert.deepEqual(copies, ["mine", "mine"]);
  });
});

describe.skipIf(process.platform === "win32")("FileCloner with a file of another disk", () => {
  it("copies nothing by a file's number that was read on another disk, alone or with others", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b", "alone/x": "", "group/x": "" });
    const [a, b]: readonly string[] = ["a.txt", "b.txt"].map(t => workspace.pathOf(t));
    const [of, here] = [FileFingerprint.fromStats(await lstat(a!, { bigint: true })), FileFingerprint.fromStats(await lstat(b!, { bigint: true }))];
    const cloner: FileCloner = new FileCloner();

    for (const device of [of.device! + 1n, null]) {
      const elsewhere: FileFingerprint = new FileFingerprint(of.size, of.modifiedNs, of.fileId, of.permissions, device);
      await assert.rejects(cloner.copyOnlyAsync(a!, elsewhere, workspace.pathOf("alone/a.txt")));
      await cloner.cloneIntoAsync(new Map<string, FileFingerprint>([[a!, elsewhere], [b!, here]]), workspace.pathOf("group"));
    }

    assert.deepEqual([await readdir(workspace.pathOf("alone")), (await readdir(workspace.pathOf("group"))).sort()], [["x"], [...canClone ? [cloner.nameOf(b!, here)] : [], "x"].sort()]);
  });
});

describe.skipIf(!canClone)("FileCloner", { timeout: 30_000 }, () => {
  afterEach(async () => {
    room.bytes = null;
    await Workspace.endAsync();
  });

  it("brings back files too large for the pack that a command changed, deleted and made", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": long, "b/a.txt": `${long}b`, "b/A.log": `${long}c` });

    const entry: IJournalEntry = await workspace.recordAsync(async () => {
      await appendFile(workspace.pathOf("a.txt"), "more");
      await rm(workspace.pathOf("b"), { recursive: true });
      await writeFile(workspace.pathOf("new.txt"), `${long}new`);
    });
    await workspace.undoAsync(entry);

    assert.deepEqual([await workspace.readAsync("a.txt"), await workspace.readAsync("b/a.txt"), await workspace.readAsync("b/A.log"), await workspace.readAsync("new.txt")],
      [long, `${long}b`, `${long}c`, null]);
  });

  it("undoes two commands on the same file one after the other, after a restart too", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": long });
    const first: IJournalEntry = await workspace.recordAsync(() => writeFile(workspace.pathOf("a.txt"), `${long}1`));
    const second: IJournalEntry = await workspace.recordAsync(() => writeFile(workspace.pathOf("a.txt"), `${long}2`));
    await workspace.restartAsync();

    await workspace.undoAsync(second);
    const between: string | null = await workspace.readAsync("a.txt");
    await workspace.undoAsync(first);

    assert.deepEqual([between, await workspace.readAsync("a.txt")], [`${long}1`, long]);
  });

  it("refuses when the file was changed since, and leaves it", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": long });
    const entry: IJournalEntry = await workspace.recordAsync(() => writeFile(workspace.pathOf("a.txt"), `${long}1`));
    await writeFile(workspace.pathOf("a.txt"), `${long}2`);

    assert.equal((await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "")).undone, false);
    assert.equal(await workspace.readAsync("a.txt"), `${long}2`);
  });

  it("gives each name of the same file a copy of its own", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": long });
    await link(workspace.pathOf("a.txt"), workspace.pathOf("b.txt"));
    const names: readonly string[] = ["a.txt", "b.txt"].map(t => workspace.pathOf(t));
    const fingerprint: FileFingerprint = FileFingerprint.fromStats(await lstat(names[0]!, { bigint: true }));
    const blobs: SnapshotBlobs = await SnapshotBlobs.openAsync(path.join(workspace.root, "blobs"), undefined, undefined, workspace.folder);
    const kept: Map<string, string | null> = new Map<string, string | null>();

    await blobs.cloneAllAsync(new Map<string, FileFingerprint>(names.map(t => [t, fingerprint] as const)), (source, entry) => {
      kept.set(source, entry.blob.file);
      return true;
    }, new AbortController().signal);
    const contents: readonly string[] = await Promise.all([...kept.values()].map(t => readFile(t!, "utf8")));
    await blobs.closeAsync();

    assert.deepEqual([[...kept.keys()].sort(), new Set<string | null>(kept.values()).size, contents], [names, 2, [long, long]]);
  });

  it("keeps the file's permissions", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": long });
    await chmod(workspace.pathOf("a.txt"), 0o750);

    const entry: IJournalEntry = await workspace.recordAsync(async () => {
      await writeFile(workspace.pathOf("a.txt"), "short");
      await chmod(workspace.pathOf("a.txt"), 0o600);
    });
    await workspace.undoAsync(entry);

    assert.deepEqual([(await stat(workspace.pathOf("a.txt"))).mode & 0o777, await workspace.readAsync("a.txt")], [0o750, long]);
  });

  it("removes the copies that nothing needs any more, and never one that a command needs", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": long });
    const entry: IJournalEntry = await workspace.recordAsync(() => writeFile(workspace.pathOf("a.txt"), `${long}1`));

    assert.deepEqual([(await workspace.filesOfStoreAsync()).length, (await workspace.filesOfHistoryAsync()).length], [1, 2]);
    await workspace.undoAsync(entry);
  });

  it("keeps the newest command with large files over the automatic limit while the disk has room for them, and never over one the person set", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": long });
    await workspace.recordAsync(() => writeFile(workspace.pathOf("a.txt"), `${long}1`));
    await workspace.recordAsync(() => writeFile(workspace.pathOf("a.txt"), `${long}2`));
    const folder: string = path.join(workspace.root, "store-history");
    const records: readonly JournalRecord[] = await new UndoHistory(folder).openAsync();
    const excessAsync = async (free: number, limit: number | null): Promise<readonly number[]> => {
      room.bytes = free;
      const excess: readonly JournalRecord[] = await new UndoHistory(folder, () => limit).excessOfAsync(records);
      return excess.map(t => records.indexOf(t));
    };

    assert.equal(records.length, 2);
    assert.deepEqual([await excessAsync(1_000, null), await excessAsync(100, null), await excessAsync(1_000_000, 100), await excessAsync(1_000_000, null)], [[1], [0, 1], [0, 1], []]);
  });

  it("promises nothing when the copy of a command is gone", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": long });
    const entry: IJournalEntry = await workspace.recordAsync(() => writeFile(workspace.pathOf("a.txt"), `${long}1`));
    for (const name of await workspace.filesOfHistoryAsync())
      await rm(path.join(workspace.root, "store-history", name));

    assert.equal((await workspace.journal.undoAsync(entry.id, entry.endedAt ?? "")).undone, false);
    assert.equal(await workspace.readAsync("a.txt"), `${long}1`);
  });

  it("clones nothing on Windows", async () => {
    assert.equal(await new FileCloner("win32").canCloneAsync(tmpdir(), tmpdir()), false);
  });
});
