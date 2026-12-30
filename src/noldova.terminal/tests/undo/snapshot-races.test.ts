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
import type { BigIntStats, PathLike, Stats, StatOptions } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { appendFile, chmod, mkdir, mkdtemp, open, readdir, readFile, rename as moveAsync, rm, stat, truncate, utimes, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, vi } from "vitest";

import { EntryState } from "../../src/undo/enums/entry-state.ts";
import { NotUndoableReason } from "../../src/undo/enums/not-undoable-reason.ts";
import type { IJournalEntry } from "../../src/undo/interfaces/i-journal-entry.ts";
import type { IUndoResult } from "../../src/undo/interfaces/i-undo-result.ts";
import type { BaselineEntry } from "../../src/undo/models/baseline-entry.ts";
import { FolderBeforeMark } from "../../src/undo/models/folder-before-mark.ts";
import type { JournalRecord } from "../../src/undo/models/journal-record.ts";
import type { SnapshotEnd } from "../../src/undo/models/snapshot-end.ts";
import type { SnapshotOmissions } from "../../src/undo/models/snapshot-omissions.ts";
import { SnapshotRecording } from "../../src/undo/models/snapshot-recording.ts";
import type { UndoOutcome } from "../../src/undo/models/undo-outcome.ts";
import { SnapshotSpace } from "../../src/undo/models/snapshot-space.ts";
import { FolderBaseline } from "../../src/undo/services/folder-baseline.ts";
import { FolderSnapshot } from "../../src/undo/services/folder-snapshot.ts";
import { SnapshotBlobs } from "../../src/undo/services/snapshot-blobs.ts";
import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import { SnapshotUndo } from "../../src/undo/services/snapshot-undo.ts";
import { UndoHistory } from "../../src/undo/services/undo-history.ts";
import type { FileSteps, HandleStep } from "../fixtures/file-steps.fixture.ts";

const steps: FileSteps = await vi.hoisted(async (): Promise<FileSteps> => new (await import("../fixtures/file-steps.fixture.ts")).FileSteps());

vi.mock("node:fs/promises", async importOriginal => {
  const actual: typeof import("node:fs/promises") = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    open: async (file: PathLike, flags: string): Promise<FileHandle> => {
      await steps.before?.("open", String(file), flags);
      const handle: FileHandle = await actual.open(file, flags);
      steps.opened?.(handle, String(file), flags);
      return handle;
    },
    lstat: async (file: PathLike, options: { bigint: true }): Promise<BigIntStats> => {
      await steps.before?.("lstat", String(file), "");
      return actual.lstat(file, options);
    },
    realpath: async (file: PathLike): Promise<string> => {
      const found: string = await actual.realpath(file);
      return steps.realPathOf?.(String(file), found) ?? found;
    },
    link: async (from: PathLike, to: PathLike): Promise<void> => {
      await steps.before?.("link", String(to), "");
      await actual.link(from, to);
    },
    rename: async (from: PathLike, to: PathLike): Promise<void> => {
      await steps.before?.("rename", String(to), "");
      await actual.rename(from, to);
    },
    readFile: async (file: PathLike, options: "utf8"): Promise<string> => {
      await steps.before?.("readFile", String(file), "");
      return actual.readFile(file, options);
    },
    rm: async (file: PathLike, options: { recursive?: boolean; force?: boolean }): Promise<void> => {
      await steps.before?.("rm", String(file), "");
      await actual.rm(file, options);
    },
    stat: async (file: PathLike, options?: StatOptions): Promise<Stats | BigIntStats> => {
      await steps.before?.("stat", String(file), "");
      return await actual.stat(file, options) as Stats | BigIntStats;
    },
    readdir: async (file: PathLike, options: { withFileTypes: true }) => {
      await steps.before?.("readdir", String(file), "");
      return actual.readdir(file, options);
    }
  };
});

const roots: string[] = [];
const stores: SnapshotBlobs[] = [];

class Workspace {
  public readonly folder: string;
  public readonly blobs: SnapshotBlobs;
  public readonly baseline: FolderBaseline;

  private constructor(folder: string, blobs: SnapshotBlobs, baseline: FolderBaseline) {
    this.folder = folder;
    this.blobs = blobs;
    this.baseline = baseline;
  }

  public static async createAsync(files: Readonly<Record<string, string>>): Promise<Workspace> {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-races-"));
    roots.push(root);
    const folder: string = path.join(root, "work");
    await mkdir(folder, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await writeFile(path.join(folder, name), content);
    }
    const blobs: SnapshotBlobs = await SnapshotBlobs.openAsync(path.join(root, "blobs"));
    stores.push(blobs);
    const baseline: FolderBaseline | null = await FolderBaseline.buildAsync(folder, blobs, 100, 1024n, Number.MAX_SAFE_INTEGER, FolderBaseline.walkMilliseconds, new AbortController().signal);
    assert.ok(baseline);
    return new Workspace(folder, blobs, baseline);
  }

  public pathOf(name: string): string {
    return path.join(this.folder, name);
  }

  public async packsAsync(): Promise<readonly string[]> {
    return (await readdir(path.join(path.dirname(this.folder), "blobs"))).filter(t => t.endsWith(".pack"));
  }

  public async restoredAsync(name: string): Promise<string> {
    const entry = this.baseline.entryOf(name);
    assert.ok(entry);
    const target: string = path.join(path.dirname(this.folder), "restored", name);
    await this.blobs.restoreAsync(entry.blob, target, entry.fingerprint.permissions);
    return readFile(target, "utf8");
  }
}

afterEach(async () => {
  vi.restoreAllMocks();
  steps.reset();
  for (const store of stores.splice(0))
    await store.closeAsync();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe("FolderBaseline while files change under it", () => {
  it("keeps a file written while it was read only after reading it again unchanged", async () => {
    const workspace: Workspace = await Workspace.createAsync({});
    await writeFile(workspace.pathOf("a.txt"), "abcdef");
    steps.onStatOf(workspace.pathOf("a.txt"), 1, () => truncate(workspace.pathOf("a.txt"), 1));

    const refresh = await workspace.baseline.refreshAsync(["a.txt"]);

    assert.deepEqual([refresh.changes.map(t => t.path), refresh.skippedPaths], [["a.txt"], []]);
    assert.equal(await workspace.restoredAsync("a.txt"), "a");
  });

  it("skips a changed folder the ignore rules leave out, without reading the files in it", async () => {
    const workspace: Workspace = await Workspace.createAsync({ ".gitignore": "dist/\n" });
    await mkdir(workspace.pathOf("dist"));
    await writeFile(path.join(workspace.pathOf("dist"), "out.js"), "built");

    const refresh = await workspace.baseline.refreshAsync(["dist"]);

    assert.deepEqual([refresh.changes, refresh.skippedPaths], [[], ["dist"]]);
  });

  it("skips a file that changes every time it is read, and one it can't open or read", async () => {
    const workspace: Workspace = await Workspace.createAsync({});
    for (const name of ["busy.txt", "gone.txt", "locked.txt"])
      await writeFile(workspace.pathOf(name), name);
    steps.onStatOf(workspace.pathOf("busy.txt"), Number.POSITIVE_INFINITY, () => appendFile(workspace.pathOf("busy.txt"), "more"));
    const opened: HandleStep | null = steps.opened;
    steps.opened = (handle, file, flags) => {
      opened?.(handle, file, flags);
      if (file === workspace.pathOf("locked.txt"))
        vi.spyOn(handle, "read").mockRejectedValue(new Error("EIO: i/o error, read"));
    };
    steps.before = async (operation, file) => {
      if (operation === "open" && file === workspace.pathOf("gone.txt"))
        await rm(file, { force: true });
    };

    const refresh = await workspace.baseline.refreshAsync(["busy.txt", "gone.txt", "locked.txt"]);

    assert.deepEqual([refresh.changes, refresh.skippedPaths, [...refresh.unreadablePaths].sort()], [[], [], ["busy.txt", "gone.txt", "locked.txt"]]);
    assert.deepEqual(["busy.txt", "gone.txt", "locked.txt"].map(t => workspace.baseline.entryOf(t)), [null, null, null]);
  });

  it("forgets what a file held once it can't keep it, and lists no change to it until it keeps it again", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await writeFile(workspace.pathOf("a.txt"), "a2");
    await writeFile(workspace.pathOf("n.txt"), "n");
    steps.before = async (operation, file) => {
      if (operation === "open" && (file === workspace.pathOf("a.txt") || file === workspace.pathOf("n.txt")))
        throw new Error("EBUSY: resource busy or locked, open");
    };

    const locked = await workspace.baseline.refreshAsync(["a.txt", "n.txt"]);
    const held: readonly (BaselineEntry | null)[] = ["a.txt", "n.txt"].map(t => workspace.baseline.entryOf(t));
    steps.before = null;
    await writeFile(workspace.pathOf("n.txt"), "n2");
    await rm(workspace.pathOf("a.txt"));
    const unlocked = await workspace.baseline.refreshAsync(["a.txt", "n.txt"]);
    await writeFile(workspace.pathOf("n.txt"), "n33");
    const kept = await workspace.baseline.refreshAsync(["n.txt"]);

    assert.deepEqual([locked.changes, [...locked.unreadablePaths].sort(), held], [[], ["a.txt", "n.txt"], [null, null]]);
    assert.deepEqual([unlocked.changes, [...unlocked.unreadablePaths].sort()], [[], ["a.txt", "n.txt"]]);
    assert.deepEqual([kept.changes.map(t => t.path), kept.changes.map(t => Object.isNull(t.before)), kept.unreadablePaths], [["n.txt"], [false], []]);
  });

  it("finds nothing in a changed folder that is gone before it is read", async () => {
    const workspace: Workspace = await Workspace.createAsync({});
    await mkdir(workspace.pathOf("new"));
    await writeFile(path.join(workspace.pathOf("new"), "b.txt"), "b");
    steps.before = async (operation, file) => {
      if (operation === "readdir" && file === workspace.pathOf("new"))
        await rm(file, { recursive: true, force: true });
    };

    const refresh = await workspace.baseline.refreshAsync(["new"]);

    assert.deepEqual([refresh.changes, refresh.skippedPaths], [[], []]);
  });
});

describe("FolderBaseline's first build", () => {
  it("keeps the smaller files of a folder over its byte cap, and reads none of the others", async () => {
    const workspace: Workspace = await Workspace.createAsync({});
    await writeFile(workspace.pathOf("a.txt"), "a".repeat(600));
    await writeFile(workspace.pathOf("b.txt"), "b".repeat(601));
    await writeFile(workspace.pathOf("big.bin"), "c".repeat(2048));
    await writeFile(workspace.pathOf("gone.txt"), "d".repeat(600));
    const reads: string[] = [];
    steps.before = async (operation, file, flags) => {
      if (operation === "open" && flags === "r")
        reads.push(file);
      if (operation === "lstat" && file === workspace.pathOf("gone.txt"))
        await rm(file, { force: true });
    };

    const over: FolderBaseline | null = await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, 1_200, FolderBaseline.walkMilliseconds, new AbortController().signal);
    const readsWhenOver: readonly string[] = [...reads];
    const under: FolderBaseline | null = await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, 1_201, FolderBaseline.walkMilliseconds, new AbortController().signal);

    assert.deepEqual([["a.txt", "b.txt", "big.bin"].map(t => over?.entryOf(t) !== null), readsWhenOver], [[true, false, false], [workspace.pathOf("a.txt")]]);
    assert.ok(under);
    assert.deepEqual(["a.txt", "b.txt", "big.bin", "gone.txt"].map(t => under.entryOf(t) !== null), [true, true, false, false]);
  });
  it("builds no baseline once its walk passes its time limit or it is stopped, reading no file", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await mkdir(workspace.pathOf("sub"));
    await writeFile(workspace.pathOf("sub/b.txt"), "b");
    const stopping: AbortController = new AbortController();
    const reads: string[] = [];
    steps.before = async (operation, file, flags) => {
      if (operation === "open" && flags === "r")
        reads.push(file);
      if (operation === "readdir" && file === workspace.pathOf("sub"))
        stopping.abort();
    };

    const late: FolderBaseline | null = await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, Number.MAX_SAFE_INTEGER, 0,
      new AbortController().signal);
    const stopped: FolderBaseline | null = await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, Number.MAX_SAFE_INTEGER,
      FolderBaseline.walkMilliseconds, stopping.signal);

    assert.deepEqual([late, stopped, reads], [null, null, []]);
  });

  it("stops reading files once it is stopped while more are waiting than it reads at once, and builds no baseline", async () => {
    const workspace: Workspace = await Workspace.createAsync(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`f${i}.txt`, "f"])));
    const stopping: AbortController = new AbortController();
    const reads: string[] = [];
    steps.before = async (operation, file, flags) => {
      if (operation === "open" && flags === "r") {
        reads.push(file);
        stopping.abort();
      }
    };

    const stopped: FolderBaseline | null = await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, Number.MAX_SAFE_INTEGER,
      FolderBaseline.walkMilliseconds, stopping.signal);

    assert.deepEqual([stopped, reads.length < 65], [null, true]);
  });
});

describe("FolderSnapshot while files change under it", () => {
  it("stops building its baseline when it closes, before it reads any file", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" });
    const snapshot: FolderSnapshot = await FolderSnapshot.startAsync(workspace.folder, path.join(path.dirname(workspace.folder), "snapshot"), process.platform,
      100, 1024n, 1_000_000, new SnapshotSpace(Number.MAX_SAFE_INTEGER));
    const reads: string[] = [];
    let closing: Promise<void> = Promise.resolve();
    steps.before = async (operation, file, flags) => {
      if (operation === "open" && flags === "r")
        reads.push(file);
      if (operation === "readdir" && file === workspace.folder && reads.length === 0)
        closing = snapshot.closeAsync();
    };

    await snapshot.readyAsync();
    await closing;

    assert.deepEqual(reads.filter(t => t.startsWith(workspace.folder)), []);
  });

  it("starts no new baseline when it closes while a catch-up that finds new ignore rules is still reading", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const snapshot: FolderSnapshot = await FolderSnapshot.startAsync(workspace.folder, path.join(path.dirname(workspace.folder), "snapshot"), process.platform,
      100, 1024n, 1_000_000, new SnapshotSpace(Number.MAX_SAFE_INTEGER));
    await snapshot.readyAsync();
    const reads: string[] = [];
    let closing: Promise<void> | null = null;
    steps.before = async (operation, file) => {
      if (operation !== "lstat" || !file.startsWith(workspace.folder))
        return;
      closing ??= snapshot.closeAsync();
    };
    await writeFile(workspace.pathOf(".gitignore"), "b.txt\n");

    await snapshot.catchUpAsync();
    steps.before = async (operation, file, flags) => {
      if (operation === "open" && flags === "r")
        reads.push(file);
    };
    await closing;

    assert.deepEqual([closing === null, reads.filter(t => t.startsWith(workspace.folder))], [false, []]);
  });

  it("can't undo a command when a file it couldn't read changed just before it or during it", async () => {
    const workspace: Workspace = await Workspace.createAsync({});
    const snapshot: FolderSnapshot = await FolderSnapshot.startAsync(workspace.folder, path.join(path.dirname(workspace.folder), "snapshot"), process.platform,
      100, 1024n, 1_000_000, new SnapshotSpace(Number.MAX_SAFE_INTEGER));
    await snapshot.readyAsync();
    steps.before = async (operation, file) => {
      if (operation === "open" && file === workspace.pathOf("locked.txt"))
        throw new Error("EBUSY: resource busy or locked, open");
    };
    await writeFile(workspace.pathOf("locked.txt"), "locked");

    const recording: SnapshotRecording = new SnapshotRecording();
    const reason: NotUndoableReason | null = await snapshot.beginAsync(recording, Date.now());
    await writeFile(workspace.pathOf("locked.txt"), "locked again");
    const end: SnapshotEnd = await snapshot.endAsync(recording);
    await snapshot.closeAsync();

    assert.deepEqual([reason, end.changes, end.reasons], [NotUndoableReason.ChangedJustBefore, [], [NotUndoableReason.UnreadableFiles]]);
  });
});

describe("SnapshotJournal while files change under it", () => {
  it("names, by its full path, a file a command wrote that it couldn't read", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const journal: SnapshotJournal = new SnapshotJournal(path.join(path.dirname(workspace.folder), "journal"), process.platform, removedFilesIn(path.dirname(workspace.folder)), 100, 1024n);
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "a command", Date.now());
    steps.before = async (operation, file) => {
      if (operation === "open" && file === workspace.pathOf("locked.txt"))
        throw new Error("EBUSY: resource busy or locked, open");
    };
    await writeFile(workspace.pathOf("locked.txt"), "locked");
    const entry: IJournalEntry = await journal.endAsync(token);
    const omissions: SnapshotOmissions | null = journal.omissionsOf(entry.id);
    await journal.closeAsync();

    assert.deepEqual([entry.reasons, omissions?.unreadablePaths, omissions?.tooLargeChanges, omissions?.linkPaths],
      [[NotUndoableReason.UnreadableFiles], [workspace.pathOf("locked.txt")], [], []]);
  });

  /** Lets the disk do its other work, as much as two writes of an entry take. */
  async function letOthersWorkAsync(): Promise<void> {
    for (let turn: number = 0; turn < 40; turn++)
      await stat(tmpdir());
  }

  it("can undo a command that removed a file between the look at the folder and the mark written into it", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "gone.txt": "gone" });
    const root: string = path.dirname(workspace.folder);
    const journal: SnapshotJournal = new SnapshotJournal(path.join(root, "journal"), "win32", removedFilesIn(root), 100, 1024n);
    await journal.prepareAsync(workspace.folder);
    await utimes(workspace.folder, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const { readAsync } = FolderBeforeMark;
    vi.spyOn(FolderBeforeMark, "readAsync").mockImplementationOnce(async folder => {
      const read: FolderBeforeMark | null = await readAsync(folder);
      await rm(workspace.pathOf("gone.txt"));
      return read;
    });

    const token: string = await journal.beginAsync("terminal", workspace.folder, "", Date.now());
    await writeFile(workspace.pathOf("a.txt"), "a2");
    const entry: IJournalEntry = await journal.endAsync(token);
    const undone: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    await journal.closeAsync();

    assert.deepEqual([entry.reasons, entry.changes.map(t => path.basename(t.path)), undone.refusal], [[], ["a.txt", "gone.txt"], null]);
    assert.deepEqual([await readFile(workspace.pathOf("gone.txt"), "utf8"), await readFile(workspace.pathOf("a.txt"), "utf8")], ["gone", "a"]);
  });

  it("dates what was gone before the look at the folder by the folder's own time", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "gone.txt": "gone" });
    await rm(workspace.pathOf("gone.txt"));
    const removedAt: Date = new Date("2026-01-02T03:04:05Z");
    await utimes(workspace.folder, removedAt, removedAt);

    const before: FolderBeforeMark | null = await FolderBeforeMark.readAsync(workspace.folder);

    assert.equal(await workspace.baseline.removedAtNsAsync("gone.txt", before), BigInt(removedAt.getTime()) * 1_000_000n);
    assert.equal(await FolderBeforeMark.readAsync(workspace.pathOf("no-folder")), null);
  });

  /** The first entry to be put in its place waits until another write of it is asked for, and that one lets it go first, as on a busy disk. */
  function crossEntries(): void {
    const second: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    const { writeAsync } = UndoHistory.prototype;
    let writes: number = 0;
    let renames: number = 0;
    vi.spyOn(UndoHistory.prototype, "writeAsync").mockImplementation(function (this: UndoHistory, record: JournalRecord): Promise<void> {
      if (++writes === 2)
        second.resolve();
      return writeAsync.call(this, record);
    });
    steps.before = async (operation, file) => {
      if (operation !== "rename" || !file.endsWith(".json") || ++renames > 2)
        return;
      if (renames === 1)
        await second.promise;
      for (let round: number = 0; round < renames; round++)
        await letOthersWorkAsync();
    };
  }

  it.each(["undone", "ended"])("keeps a command's entry whole and its undo working when its name comes while it's being %s", async step => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const root: string = path.dirname(workspace.folder);
    const startAsync = async (): Promise<SnapshotJournal> => {
      const started: SnapshotJournal = new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
      await started.openAsync();
      return started;
    };
    const journal: SnapshotJournal = await startAsync();
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "", Date.now());
    await writeFile(workspace.pathOf("a.txt"), "a2");
    const naming: Promise<void>[] = [];
    if (step === "ended") {
      crossEntries();
      const { before } = steps;
      steps.before = async (operation, file, flags) => {
        if (operation === "rename" && file.endsWith(".json") && naming.length === 0)
          naming.push(journal.nameAsync(token, "make"));
        await before?.(operation, file, flags);
      };
    }
    const entry: IJournalEntry = await journal.endAsync(token);
    if (step === "undone") {
      crossEntries();
      naming.push(journal.nameAsync(token, "make"));
    }
    const undone: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    await Promise.all(naming);
    steps.before = null;
    await journal.closeAsync();
    const later: SnapshotJournal = await startAsync();
    const kept: readonly IJournalEntry[] = await later.listAsync();
    await later.closeAsync();

    assert.deepEqual([entry.state, undone.refusal, await readFile(workspace.pathOf("a.txt"), "utf8")], [EntryState.Undoable, null, "a"]);
    assert.deepEqual(kept.map(t => [t.label, t.state]), [["make", EntryState.Undone]]);
  });
});

describe("SnapshotJournal after an undo that couldn't put everything back", () => {
  it.each(["the next undo", "the next start"])("gives the files their names back on %s", async when => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const root: string = path.dirname(workspace.folder);
    const start = (): SnapshotJournal => new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
    const journal: SnapshotJournal = start();
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("a.txt"), "a2");
    const entry: IJournalEntry = await journal.endAsync(token);
    let isBroken: boolean = false;
    steps.before = async (operation, file) => {
      isBroken ||= operation === "rename" && path.basename(file).startsWith("kept-by-undo-");
      if (operation === "link" && isBroken)
        throw new Error("EIO: i/o error, link");
    };

    const failed: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    const left: readonly string[] = await readdir(workspace.folder);
    steps.before = null;
    let later: SnapshotJournal = journal;
    if (when === "the next start") {
      await journal.closeAsync();
      later = start();
      await later.openAsync();
      assert.equal(await readFile(workspace.pathOf("a.txt"), "utf8"), "a2");
    }
    const undone: IUndoResult = await later.undoAsync(token, entry.endedAt);
    await later.closeAsync();

    assert.deepEqual([failed.refusal, left.includes("a.txt"), undone.undone], ["Unfinished", false, true]);
    assert.deepEqual([await readdir(workspace.folder), await readFile(workspace.pathOf("a.txt"), "utf8")], [["a.txt"], "a"]);
  });
});

describe("SnapshotJournal's answer to an undo that is done but left something", () => {
  it.each([["kept", "kept-by-undo-a.txt"], ["unfinished", "a.txt"]])("says it's undone and names what is %s", async (left, name) => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const root: string = path.dirname(workspace.folder);
    const start = (): SnapshotJournal => new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
    const journal: SnapshotJournal = start();
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("a.txt"), "a2");
    await writeFile(workspace.pathOf("made.txt"), "made");
    const entry: IJournalEntry = await journal.endAsync(token);
    const writer: FileHandle = await open(workspace.pathOf("a.txt"), "a");
    let isInStore: boolean = false;
    steps.before = async (operation, file) => {
      if (operation === "rename" && file.endsWith(`${path.sep}made.txt`)) {
        isInStore = true;
        await writer.appendFile(" and mine");
      }
      if (left === "unfinished" && isInStore && operation === "link")
        throw new Error("EIO: i/o error, link");
    };

    const undone: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    steps.before = null;
    await writer.close();
    const again: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    await journal.closeAsync();
    const later: SnapshotJournal = start();
    await later.openAsync();
    await later.closeAsync();

    assert.deepEqual([undone.undone, undone.refusal, left === "kept" ? undone.keptPaths : undone.unfinishedPaths, again.refusal], [true, null, [workspace.pathOf(name)], "AlreadyUndone"]);
    assert.deepEqual((await readdir(workspace.folder)).sort(), ["a.txt", "kept-by-undo-a.txt"]);
    assert.deepEqual([await readFile(workspace.pathOf("a.txt"), "utf8"), await readFile(workspace.pathOf("kept-by-undo-a.txt"), "utf8")], ["a", "a2 and mine"]);
  });
});

describe("SnapshotJournal with a file the command made that can't leave the store", () => {
  it.each(["the next undo", "the next start"])("names where it is, keeps it out of the trash, and brings back what a program wrote into it on %s", async when => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const root: string = path.dirname(workspace.folder);
    const start = (): SnapshotJournal => new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
    const journal: SnapshotJournal = start();
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("a.txt"), "a2");
    await writeFile(workspace.pathOf("made.txt"), "made");
    const entry: IJournalEntry = await journal.endAsync(token);
    const writer: FileHandle = await open(workspace.pathOf("made.txt"), "a");
    let isInStore: boolean = false;
    steps.before = async (operation, file) => {
      if (operation !== "rename")
        return;
      // The entry itself is written with a rename too.
      if (isInStore && !file.endsWith(".json"))
        throw Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" });
      if (file.endsWith(`${path.sep}made.txt`)) {
        isInStore = true;
        await writer.appendFile(" and mine");
      }
    };

    const failed: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    await writer.close();
    const kept: readonly string[] = await Promise.all(failed.keptPaths.map(t => readFile(t, "utf8")));
    // It fails again, and says again where the file is.
    const stillThere: (readonly string[])[] = [(await journal.undoAsync(token, entry.endedAt)).keptPaths];
    let later: SnapshotJournal = journal;
    if (when === "the next start") {
      await journal.closeAsync();
      const broken: SnapshotJournal = start();
      await broken.openAsync();
      stillThere.push((await broken.undoAsync(token, entry.endedAt)).keptPaths);
      await broken.closeAsync();
    }
    steps.before = null;
    if (when === "the next start") {
      later = start();
      await later.openAsync();
    }
    const refused: IUndoResult = await later.undoAsync(token, entry.endedAt);
    await later.closeAsync();

    assert.deepEqual(stillThere, when === "the next undo" ? [failed.keptPaths] : [failed.keptPaths, failed.keptPaths]);
    assert.deepEqual([failed.refusal, failed.paths.includes(workspace.pathOf("made.txt")), kept], ["Unfinished", true, ["made and mine"]]);
    assert.deepEqual([refused.refusal, refused.paths, await readFile(workspace.pathOf("made.txt"), "utf8"), await readFile(workspace.pathOf("a.txt"), "utf8")],
      ["Stale", [workspace.pathOf("made.txt")], "made and mine", "a"]);
    assert.deepEqual([(await readdir(workspace.folder)).sort(), (await readdir(path.join(root, "trash"), { recursive: true }).catch(() => [])).filter(t => t.endsWith("made.txt"))], [["a.txt", "made.txt"], []]);
  });
});

describe("SnapshotJournal whose entry can't be read at a start", () => {
  it("keeps the entry, its copies and the files that still go back for the next start", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const root: string = path.dirname(workspace.folder);
    const start = (): SnapshotJournal => new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
    const journal: SnapshotJournal = start();
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("made.txt"), "made");
    const entry: IJournalEntry = await journal.endAsync(token);
    const writer: FileHandle = await open(workspace.pathOf("made.txt"), "a");
    let isInStore: boolean = false;
    steps.before = async (operation, file) => {
      if (operation !== "rename" || file.endsWith(".json"))
        return;
      if (isInStore)
        throw Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" });
      isInStore = file.endsWith(`${path.sep}made.txt`);
      if (isInStore)
        await writer.appendFile(" and mine");
    };
    const failed: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    await writer.close();
    await journal.closeAsync();
    steps.before = async (operation, file) => {
      if (operation === "readFile" && file.endsWith(".json"))
        throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" });
    };
    const unread: SnapshotJournal = start();
    await unread.openAsync();
    const listed: number = (await unread.listAsync()).length;
    await unread.undoAsync("none", null);
    await unread.closeAsync();
    steps.before = null;
    const later: SnapshotJournal = start();
    await later.openAsync();
    const back: readonly IJournalEntry[] = await later.listAsync();
    await later.closeAsync();

    assert.deepEqual([failed.refusal, listed, back.map(t => t.id)], ["Unfinished", 0, [token]]);
    assert.deepEqual([await readdir(workspace.folder), await readFile(workspace.pathOf("made.txt"), "utf8"), await readdir(path.join(root, "trash")).catch(() => [])],
      [["a.txt", "made.txt"], "made and mine", []]);
  });
});

describe("SnapshotJournal with one entry it can't read at a start", () => {
  /** Two commands in the folder, and a start that can't read the entry of the second. */
  async function startAsync(): Promise<{ readonly workspace: Workspace; readonly start: () => Promise<SnapshotJournal>; readonly journal: SnapshotJournal; readonly entries: readonly IJournalEntry[] }> {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const root: string = path.dirname(workspace.folder);
    const start = async (): Promise<SnapshotJournal> => {
      const journal: SnapshotJournal = new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
      await journal.openAsync();
      return journal;
    };
    const first: SnapshotJournal = await start();
    await first.prepareAsync(workspace.folder);
    const entries: IJournalEntry[] = [];
    for (const name of ["b.txt", "c.txt"]) {
      const token: string = await first.beginAsync("terminal", workspace.folder, "make", Date.now());
      await writeFile(workspace.pathOf(name), "made");
      entries.push(await first.endAsync(token));
    }
    await first.closeAsync();
    steps.before = async (operation, file) => {
      if (operation === "readFile" && file.endsWith(`${entries[1]!.id}.json`))
        throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" });
    };
    const journal: SnapshotJournal = await start();
    steps.before = null;
    return { workspace, start, journal, entries };
  }

  it("undoes no older command, since the other one may be newer, but one of this run", async () => {
    const { workspace, start, journal, entries } = await startAsync();

    const older: IUndoResult = await journal.undoAsync(entries[0]!.id, entries[0]!.endedAt);
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("d.txt"), "made");
    const entry: IJournalEntry = await journal.endAsync(token);
    const newer: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    await journal.closeAsync();
    const later: SnapshotJournal = await start();
    const listed: readonly string[] = (await later.listAsync()).map(t => t.id);
    const inOrder: (string | null)[] = [];
    for (const t of [entries[0]!, entries[1]!, entries[0]!])
      inOrder.push((await later.undoAsync(t.id, t.endedAt)).refusal);
    await later.closeAsync();

    assert.deepEqual([older.refusal, newer.undone, listed.length, inOrder], ["Unread", true, 3, ["NewerEntry", null, null]]);
  });

  it("lets it go at the next start when undo was switched off meanwhile, but not a command that came after", async () => {
    const { workspace, start, journal } = await startAsync();

    await journal.clearAsync();
    const cleared: number = Date.now();
    await vi.waitFor(() => assert.ok(Date.now() > cleared));
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("d.txt"), "made");
    await journal.endAsync(token);
    await journal.closeAsync();
    const listed: (readonly string[])[] = [];
    for (let run: number = 0; run < 2; run++) {
      const later: SnapshotJournal = await start();
      listed.push((await later.listAsync()).map(t => t.id));
      await later.closeAsync();
    }

    assert.deepEqual(listed, [[token], [token]]);
    assert.deepEqual((await readdir(path.join(path.dirname(workspace.folder), "journal-history"))).filter(t => !t.startsWith(token)), ["period"]);
  });

  it.each(["stat", "readdir"])("lets all go at the next start when undo was switched off after the history couldn't be looked through: %s", async failing => {
    const { workspace, start, journal } = await startAsync();
    await journal.closeAsync();
    const root: string = path.dirname(workspace.folder);
    const history: string = path.join(root, "journal-history");
    steps.before = async (operation, file) => {
      if (operation === failing && file === history)
        throw Object.assign(new Error(`EIO: i/o error, ${operation}`), { code: "EIO" });
    };
    const blind: SnapshotJournal = new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
    await assert.rejects(blind.openAsync());
    steps.before = null;
    await blind.clearAsync();
    await blind.clearAsync();
    await blind.closeAsync();
    const kept: boolean = (await readdir(history)).includes("period");
    const later: SnapshotJournal = await start();
    const listed: number = (await later.listAsync()).length;
    await later.closeAsync();

    assert.deepEqual([kept, listed, await readdir(history)], [true, 0, ["period"]]);
  });

  it("lets a command go at the next start whose entry couldn't be removed, however often undo was switched off", async () => {
    const { workspace, start, journal, entries } = await startAsync();
    await journal.closeAsync();
    const history: string = path.join(path.dirname(workspace.folder), "journal-history");
    const stuck: SnapshotJournal = await start();
    steps.before = async (operation, file) => {
      if (operation === "rm" && file.endsWith(`${entries[1]!.id}.json`))
        throw Object.assign(new Error("EIO: i/o error, unlink"), { code: "EIO" });
    };
    await assert.rejects(stuck.clearAsync());
    const left: number = (await stuck.listAsync()).length;
    await stuck.clearAsync().catch(() => undefined);
    const again: SnapshotJournal = await start();
    const leftAgain: number = (await again.listAsync()).length;
    await again.closeAsync();
    steps.before = null;
    await stuck.closeAsync();
    const later: SnapshotJournal = await start();
    const listed: number = (await later.listAsync()).length;
    await later.closeAsync();

    assert.deepEqual([left, leftAgain, listed, await readdir(history)], [0, 0, 0, ["period"]]);
  });
});

describe("SnapshotJournal whose copies can't be closed after an undo", () => {
  it("says it's undone all the same", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const root: string = path.dirname(workspace.folder);
    const journal: SnapshotJournal = new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("a.txt"), "a2");
    const entry: IJournalEntry = await journal.endAsync(token);
    const { closeAsync } = SnapshotBlobs.prototype;
    const close = vi.spyOn(SnapshotBlobs.prototype, "closeAsync").mockImplementationOnce(async function (this: SnapshotBlobs) {
      await closeAsync.call(this);
      throw new Error("EIO: i/o error, close");
    });

    const undone: IUndoResult = await journal.undoAsync(token, entry.endedAt);
    close.mockRestore();
    const [listed] = await journal.listAsync();
    await journal.closeAsync();

    assert.deepEqual([undone.undone, undone.refusal, listed?.state, await readFile(workspace.pathOf("a.txt"), "utf8")], [true, null, EntryState.Undone, "a"]);
  });
});

describe("FolderBaseline with a file it can't look at", () => {
  it("doesn't take it for one the command made, however often it fails", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "sub/b.txt": "b" });
    const failOnB = async (operation: string, file: string): Promise<void> => {
      if (operation === "lstat" && file === workspace.pathOf("sub/b.txt"))
        throw Object.assign(new Error("EIO: i/o error, lstat"), { code: "EIO" });
    };
    steps.before = failOnB;
    const baseline: FolderBaseline | null = await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, Number.MAX_SAFE_INTEGER, FolderBaseline.walkMilliseconds, new AbortController().signal);
    const failed = await baseline!.refreshAsync(["sub/b.txt"]);
    steps.before = null;
    await writeFile(workspace.pathOf("sub/b.txt"), "b2");

    const refresh = await baseline!.refreshAsync(["sub/b.txt"]);
    await writeFile(workspace.pathOf("sub/b.txt"), "b3");
    const known = await baseline!.refreshAsync(["sub/b.txt"]);

    assert.deepEqual([failed, refresh].map(t => [t.changes, t.unreadablePaths]), [[[], ["sub/b.txt"]], [[], ["sub/b.txt"]]]);
    assert.deepEqual(known.changes.map(t => [t.path, Object.isNull(t.before)]), [["sub/b.txt", false]]);
  });
});

describe("FolderBaseline with a file that can be read again only when it's too large", () => {
  it("doesn't take it for one the command made that shrinks it", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" });
    steps.before = async (operation, file) => {
      if (operation === "lstat" && file === workspace.pathOf("b.txt"))
        throw Object.assign(new Error("EIO: i/o error, lstat"), { code: "EIO" });
    };
    const baseline: FolderBaseline | null = await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, Number.MAX_SAFE_INTEGER, FolderBaseline.walkMilliseconds, new AbortController().signal);
    steps.before = null;
    vi.spyOn(workspace.blobs, "canClone", "get").mockReturnValue(false);

    await writeFile(workspace.pathOf("b.txt"), "b".repeat(2_000));
    const large = await baseline!.refreshAsync(["b.txt"]);
    await writeFile(workspace.pathOf("b.txt"), "b2");
    const small = await baseline!.refreshAsync(["b.txt"]);
    await writeFile(workspace.pathOf("b.txt"), "b3");
    const known = await baseline!.refreshAsync(["b.txt"]);

    assert.deepEqual([large.changes, large.unreadablePaths], [[], ["b.txt"]]);
    assert.deepEqual([small.changes, small.tooLargeChanges.map(t => [t.path, t.change])], [[], [["b.txt", "Modified"]]]);
    assert.deepEqual(known.changes.map(t => [t.path, Object.isNull(t.before)]), [["b.txt", false]]);
  });
});

describe("FolderBaseline with a folder it can't look into", () => {
  it.each(["lstat", "readdir"])("takes no file in it for one the command made, when %s failed", async failing => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "sub/b.txt": "b" });
    steps.before = async (operation, file) => {
      if (operation === failing && file === workspace.pathOf("sub"))
        throw Object.assign(new Error(`EIO: i/o error, ${failing}`), { code: "EIO" });
    };
    const baseline: FolderBaseline | null = await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, Number.MAX_SAFE_INTEGER, FolderBaseline.walkMilliseconds, new AbortController().signal);
    steps.before = null;
    await writeFile(workspace.pathOf("sub/b.txt"), "b2");

    const refresh = await baseline!.refreshAsync(["sub/b.txt"]);

    assert.deepEqual([baseline!.size, refresh.changes, refresh.skippedPaths], [1, [], ["sub/b.txt"]]);
  });

  it.each(["lstat", "readdir", "the first lstat"])("takes no file in it for one a later command made, when %s failed after an earlier one", async failing => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await mkdir(workspace.pathOf("new"));
    await writeFile(workspace.pathOf("new/b.txt"), "b");
    let looks: number = 0;
    steps.before = async (operation, file) => {
      if (file === workspace.pathOf("new") && (operation === failing || failing === "the first lstat" && operation === "lstat" && ++looks === 1))
        throw Object.assign(new Error(`EIO: i/o error, ${operation}`), { code: "EIO" });
    };
    const first = await workspace.baseline.refreshAsync(["new"]);
    steps.before = null;
    await writeFile(workspace.pathOf("new/b.txt"), "b2");

    const later = await workspace.baseline.refreshAsync(["new/b.txt"]);

    assert.deepEqual([first.changes, [...first.skippedPaths, ...first.unreadablePaths], later.changes, later.skippedPaths], [[], ["new"], [], ["new/b.txt"]]);
  });

  it.each(["nothing", "a file", "a changed file", "a folder"])("takes no file for one a later command made in a folder that came between two looks where %s was", async was => {
    const workspace: Workspace = await Workspace.createAsync(was.endsWith("file") ? { "a.txt": "a", "new": "n" } : { "a.txt": "a" });
    if (was === "a changed file")
      await writeFile(workspace.pathOf("new"), "n2");
    if (was === "a folder")
      await mkdir(workspace.pathOf("new"));
    let looks: number = 0;
    steps.before = async (operation, file) => {
      // A folder is looked at once more when it's walked.
      if (operation !== "lstat" || file !== workspace.pathOf("new") || ++looks !== (was === "a folder" ? 3 : 2))
        return;
      if (was !== "nothing")
        await moveAsync(file, `${workspace.folder}-old`);
      await mkdir(workspace.pathOf("new"));
      await writeFile(workspace.pathOf("new/b.txt"), "b");
    };
    const first = await workspace.baseline.refreshAsync(["new"]);
    steps.before = null;
    await writeFile(workspace.pathOf("new/b.txt"), "b2");

    const later = await workspace.baseline.refreshAsync(["new/b.txt"]);

    assert.deepEqual([first.changes.map(t => [t.path, Object.isNull(t.after)]), first.skippedPaths, later.changes, later.skippedPaths],
      [was.endsWith("file") ? [["new", true]] : [], ["new"], [], ["new/b.txt"]]);
  });

  it("tells that a file is gone when a folder took its place", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a": "a" });
    await rm(workspace.pathOf("a"));
    await mkdir(workspace.pathOf("a"));
    await writeFile(workspace.pathOf("a/b.txt"), "b");

    const { changes } = await workspace.baseline.refreshAsync(["a"]);

    assert.deepEqual(changes.map(t => [t.path, Object.isNull(t.before), Object.isNull(t.after)]).sort(), [["a", false, true], ["a/b.txt", true, false]]);
  });

  it.each([["Read.txt", "read.txt"], ["Docs/a.txt", "docs/a.txt"], ["caf\u00e9.txt", "cafe\u0301.txt"]])("takes no file for a made one that only got another spelling of its name: %s to %s", async (old, now) => {
    const workspace: Workspace = await Workspace.createAsync({ [old]: "a", "b.txt": "b" });
    const [from, to]: readonly string[] = [old, now].map(t => t.split("/")[0]!);
    await moveAsync(workspace.pathOf(from!), workspace.pathOf(to!));
    const first = await workspace.baseline.refreshAsync([from!, to!]);
    await writeFile(workspace.pathOf(now), "a2");

    const later = await workspace.baseline.refreshAsync([now]);

    assert.deepEqual([...first.changes, ...later.changes].filter(t => Object.isNull(t.before)), []);
    assert.deepEqual([first.skippedPaths, later.skippedPaths], [[now], [now]]);
  });

  it.each([["the link", ["sub"]], ["a file under it", ["sub/b.txt"]], ["a new file under it", ["sub/new.txt"]], ["a folder under it", ["sub/deep"]], ["all of them", ["sub", "sub/b.txt", "sub/new.txt", "sub/deep"]]])(
    "reads nothing through a folder that became a link, when %s is told of", async (_, told) => {
      const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "sub/b.txt": "b" });
      const outside: string = `${workspace.folder}-outside`;
      await mkdir(path.join(outside, "deep"), { recursive: true });
      for (const name of ["b.txt", "new.txt", "deep/c.txt"])
        await writeFile(path.join(outside, name), "private");
      await rm(workspace.pathOf("sub"), { recursive: true });
      await symlink(outside, workspace.pathOf("sub"), "junction");
      const opened: string[] = [];
      steps.before = async (operation, file) => {
        if (["open", "readdir"].includes(operation) && file.startsWith(workspace.pathOf("sub")))
          opened.push(file);
      };

      const first = await workspace.baseline.refreshAsync(told);
      const later = await workspace.baseline.refreshAsync(["sub/new.txt"]);

      assert.deepEqual([opened, first.changes.filter(t => !Object.isNull(t.after)), later.changes, workspace.baseline.size <= 2], [[], [], [], true]);
      assert.deepEqual([first, later].map(t => t.linkPaths.length > 0 || t.skippedPaths.length > 0), [true, true]);
    });

  const roots: readonly (readonly [string, boolean, boolean])[] = [["leads elsewhere", true, false], ["leads elsewhere, for a file the disk spells otherwise", true, true], ["is another one", false, false], ["is another one, for a file the disk spells otherwise", false, true]];

  it.each(roots)("copies nothing when the recorded folder's path %s", async (_, isLink, isSpelled) => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" });
    const outside: string = `${workspace.folder}-outside`;
    await mkdir(outside);
    await writeFile(path.join(outside, "b.txt"), "private");
    await writeFile(workspace.pathOf("b.txt"), "b2");
    let swaps: number = 0;
    steps.before = async (operation, file) => {
      if (operation !== "open" || file !== workspace.pathOf("b.txt"))
        return;
      steps.before = null;
      await moveAsync(workspace.folder, `${workspace.folder}-old`);
      await (isLink ? symlink(outside, workspace.folder, "junction") : moveAsync(outside, workspace.folder));
      swaps++;
    };
    if (isSpelled)
      steps.realPathOf = (file, found) => file === workspace.pathOf("b.txt") ? path.join(path.dirname(found), "B.txt") : found;

    const during = await workspace.baseline.refreshAsync(["b.txt"]);
    const after = await workspace.baseline.refreshAsync(["b.txt", "a.txt"]);
    const packs: readonly string[] = await Promise.all((await workspace.packsAsync()).map(t => readFile(path.join(path.dirname(workspace.folder), "blobs", t), "utf8")));

    assert.deepEqual([swaps, during.changes, after.changes, packs.some(t => t.includes("private"))], [1, [], [], false]);
    assert.equal([during, after].every(t => t.skippedPaths.length + t.unreadablePaths.length > 0), true);
  });

  it.each([["a real folder", false], ["a folder that became a link", true]])("looks at each folder above a file the disk spells otherwise: %s", async (_, isLink) => {
    const workspace: Workspace = await Workspace.createAsync({ "sub/b.txt": "b" });
    await writeFile(workspace.pathOf("sub/b.txt"), "b2");
    let spelled: number = 0;
    steps.realPathOf = (file, found) => {
      if (file !== workspace.pathOf("sub/b.txt"))
        return found;
      spelled++;
      return path.join(path.dirname(found), "B.txt");
    };
    steps.before = async (operation, file) => {
      if (!isLink || operation !== "open" || file !== workspace.pathOf("sub/b.txt"))
        return;
      steps.before = null;
      await moveAsync(workspace.pathOf("sub"), `${workspace.folder}-old`);
      await symlink(`${workspace.folder}-old`, workspace.pathOf("sub"), "junction");
    };

    const refresh = await workspace.baseline.refreshAsync(["sub/b.txt"]);

    assert.equal(spelled > 0, true);
    assert.deepEqual(refresh.changes.map(t => t.path), isLink ? [] : ["sub/b.txt"]);
  });

  /** On Windows only links to folders can be made by everyone. */
  const linked: readonly (readonly [string, boolean, boolean])[] = [["the file", false, false], ["the file, and is one again after", false, true], ["its folder", true, false], ["its folder, and is one again after", true, true]];

  it.each(linked.filter(([, isFolder]) => isFolder || process.platform !== "win32"))(
    "copies nothing from outside when %s became a link just before it was opened", async (_, isFolder, isBack) => {
      const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "sub/b.txt": "b" });
      const outside: string = `${workspace.folder}-outside`;
      await mkdir(outside);
      await writeFile(path.join(outside, "b.txt"), "private");
      await writeFile(workspace.pathOf("sub/b.txt"), "b2");
      const place: string = workspace.pathOf(isFolder ? "sub" : "sub/b.txt");
      const back = async (): Promise<void> => {
        await rm(place);
        await moveAsync(`${workspace.folder}-old`, place);
      };
      let opens: number = 0;
      steps.before = async (operation, file) => {
        if (operation !== "open" || file !== workspace.pathOf("sub/b.txt") || ++opens > 1 && !isBack)
          return;
        await moveAsync(place, `${workspace.folder}-old`);
        await symlink(isFolder ? outside : path.join(outside, "b.txt"), place, isFolder ? "junction" : "file");
      };
      steps.opened = (_, file) => {
        if (!isBack || file !== workspace.pathOf("sub/b.txt"))
          return;
        steps.opened = null;
        steps.before = async operation => {
          if (operation !== "lstat")
            return;
          steps.before = null;
          await back();
        };
      };

      const refresh = await workspace.baseline.refreshAsync(["sub/b.txt"]);
      steps.before = null;
      steps.opened = null;
      const packs: readonly string[] = await Promise.all((await workspace.packsAsync()).map(t => readFile(path.join(path.dirname(workspace.folder), "blobs", path.basename(t)), "utf8")));

      assert.equal(opens > 0, true);
      assert.equal(packs.some(t => t.includes("private")), false);
      if (isBack)
        assert.deepEqual(refresh.changes.map(t => t.path), ["sub/b.txt"]);
      else
        assert.deepEqual([refresh.changes, refresh.skippedPaths.length + refresh.unreadablePaths.length > 0], [[], true]);
    });

  it("knows what a new folder holds when only a file in it is told of", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await mkdir(workspace.pathOf("new/sub"), { recursive: true });
    await writeFile(workspace.pathOf("new/sub/b.txt"), "b");
    await writeFile(workspace.pathOf("new/c.txt"), "c");

    const first = await workspace.baseline.refreshAsync(["new/sub/b.txt"]);
    await writeFile(workspace.pathOf("new/c.txt"), "c2");
    const later = await workspace.baseline.refreshAsync(["new/c.txt"]);

    assert.deepEqual(first.changes.map(t => t.path).sort(), ["new/c.txt", "new/sub/b.txt"]);
    assert.deepEqual(later.changes.map(t => [t.path, Object.isNull(t.before)]), [["new/c.txt", false]]);
  });

  it("takes a file for a made one again once its unknown folder is gone and made anew", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await mkdir(workspace.pathOf("new"));
    await writeFile(workspace.pathOf("new/b.txt"), "b");
    steps.before = async (operation, file) => {
      if (operation === "readdir" && file === workspace.pathOf("new"))
        throw Object.assign(new Error("EIO: i/o error, readdir"), { code: "EIO" });
    };
    await workspace.baseline.refreshAsync(["new"]);
    steps.before = null;
    await rm(workspace.pathOf("new"), { recursive: true });
    await workspace.baseline.refreshAsync(["new", "new/b.txt"]);
    await mkdir(workspace.pathOf("new"));
    await writeFile(workspace.pathOf("new/b.txt"), "b");

    const { changes, skippedPaths } = await workspace.baseline.refreshAsync(["new", "new/b.txt"]);

    assert.deepEqual([changes.map(t => [t.path, Object.isNull(t.before)]), skippedPaths], [[["new/b.txt", true]], []]);
  });

  it("isn't made for a folder whose disk isn't known", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    steps.before = async operation => {
      if (operation === "lstat")
        throw Object.assign(new Error("EIO: i/o error, lstat"), { code: "EIO" });
    };

    assert.equal(await FolderBaseline.buildAsync(workspace.folder, workspace.blobs, 100, 1024n, Number.MAX_SAFE_INTEGER, FolderBaseline.walkMilliseconds, new AbortController().signal), null);
  });
});

describe("SnapshotJournal with a file that still waits for its name", () => {
  it("refuses another undo and forgets nothing until the file has it, whether undo is switched off or not", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const root: string = path.dirname(workspace.folder);
    const journal: SnapshotJournal = new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n);
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("a.txt"), "a2");
    const entry: IJournalEntry = await journal.endAsync(token);
    const writer: FileHandle = await open(workspace.pathOf("a.txt"), "a");
    let isBroken: boolean = false;
    steps.before = async (operation, file) => {
      if (operation === "rename" && path.basename(file).startsWith("kept-by-undo-")) {
        isBroken = true;
        await writer.appendFile(" and mine");
      }
      if (operation === "link" && isBroken)
        throw new Error("EIO: i/o error, link");
    };

    const refusals: (string | null)[] = [(await journal.undoAsync(token, entry.endedAt)).refusal, (await journal.undoAsync(token, entry.endedAt)).refusal];
    await journal.clearAsync();
    const listed: number = (await journal.listAsync()).length;
    const kept: readonly string[] = await readdir(workspace.folder);
    steps.before = null;
    await journal.clearAsync();
    await writer.close();
    const content: string = await readFile(workspace.pathOf("a.txt"), "utf8");
    const left: number = (await journal.listAsync()).length;
    await journal.closeAsync();

    assert.deepEqual([refusals, listed, kept.length], [["Unfinished", "Unfinished"], 0, 1]);
    assert.deepEqual([content, await readdir(workspace.folder), left], ["a2 and mine", ["a.txt"], 0]);
  });
});

describe("SnapshotJournal while commands are forgotten", () => {
  const journalOf = (workspace: Workspace, days: () => number = () => 14): SnapshotJournal => {
    const root: string = path.dirname(workspace.folder);
    return new SnapshotJournal(path.join(root, "journal"), process.platform, removedFilesIn(root), 100, 1024n, undefined, undefined, undefined,
      new UndoHistory(path.join(root, "journal-history"), () => null, days));
  };
  const recordAsync = async (workspace: Workspace, journal: SnapshotJournal, name: string, content: string): Promise<IJournalEntry> => {
    await journal.prepareAsync(workspace.folder);
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf(name), content);
    return journal.endAsync(token);
  };
  const historyOfAsync = async (workspace: Workspace): Promise<readonly string[]> =>
    (await readdir(path.join(path.dirname(workspace.folder), "journal-history"))).filter(t => t !== "period");

  it("ends the undo that runs, drops the one that waits, and then keeps nothing but the command that came after", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" });
    const journal: SnapshotJournal = journalOf(workspace);
    await journal.openAsync();
    const first: IJournalEntry = await recordAsync(workspace, journal, "b.txt", "b2");
    const second: IJournalEntry = await recordAsync(workspace, journal, "a.txt", "a2");
    const told: (readonly [string, string, string])[] = [];
    journal.onChanged(t => told.push([t.id, t.state, t.reasons.join()]));
    const [reached, go]: readonly PromiseWithResolvers<void>[] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    steps.before = async (operation, file) => {
      if (operation !== "rename" || !path.basename(file).startsWith("kept-by-undo-"))
        return;
      steps.before = null;
      reached!.resolve();
      await go!.promise;
    };

    const [running, waiting]: readonly Promise<IUndoResult>[] = [journal.undoAsync(second.id, second.endedAt), journal.undoAsync(first.id, first.endedAt)];
    await reached!.promise;
    const clearing: Promise<void> = journal.clearAsync();
    const later: Promise<IJournalEntry> = recordAsync(workspace, journal, "c.txt", "c");
    go!.resolve();
    const results: readonly IUndoResult[] = await Promise.all([running!, waiting!]);
    await clearing;
    const kept: IJournalEntry = await later;
    const listed: readonly string[] = (await journal.listAsync()).map(t => t.id);
    await journal.closeAsync();

    assert.deepEqual(results.map(t => [t.undone, t.refusal]), [[true, null], [false, "Unknown"]]);
    assert.deepEqual(await Promise.all(["a.txt", "b.txt", "c.txt"].map(t => readFile(workspace.pathOf(t), "utf8"))), ["a", "b2", "c"]);
    assert.deepEqual([listed, (await historyOfAsync(workspace)).filter(t => !t.startsWith(kept.id))], [[kept.id], []]);
    assert.deepEqual(told.filter(([id]) => id !== kept.id).sort(), [[first.id, "NotUndoable", "Forgotten"], [second.id, "Undone", ""]].sort());
    assert.deepEqual((await readdir(workspace.folder)).sort(), ["a.txt", "b.txt", "c.txt"]);
  });

  it("answers that an undo was done when the command is dropped as it ends, and writes no entry again", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const journal: SnapshotJournal = journalOf(workspace);
    await journal.openAsync();
    const entry: IJournalEntry = await recordAsync(workspace, journal, "a.txt", "a2");
    let writes: number = 0;
    let clearing: Promise<void> = Promise.resolve();
    steps.before = async (operation, file) => {
      // The first says that the undo began, the second that it ended.
      if (operation === "rename" && file.endsWith(`${entry.id}.json`) && ++writes === 2)
        clearing = journal.clearAsync();
    };

    const result: IUndoResult = await journal.undoAsync(entry.id, entry.endedAt);
    await clearing;
    await journal.closeAsync();

    assert.deepEqual([result.undone, writes > 1, await readFile(workspace.pathOf("a.txt"), "utf8"), await historyOfAsync(workspace)], [true, true, "a", []]);
  });

  it("starts no undo that waits while the new period is still being written", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "b.txt": "b" });
    const journal: SnapshotJournal = journalOf(workspace);
    await journal.openAsync();
    const first: IJournalEntry = await recordAsync(workspace, journal, "b.txt", "b2");
    const second: IJournalEntry = await recordAsync(workspace, journal, "a.txt", "a2");
    const [running, noting, noted]: readonly PromiseWithResolvers<void>[] = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
    const go: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    steps.before = async (operation, file) => {
      if (operation === "rename" && path.basename(file).startsWith("kept-by-undo-")) {
        running!.resolve();
        await go.promise;
      }
      if (operation === "rename" && path.basename(file) === "period" && steps.before !== null) {
        noting!.resolve();
        await noted!.promise;
      }
    };

    const undos: readonly Promise<IUndoResult>[] = [journal.undoAsync(second.id, second.endedAt), journal.undoAsync(first.id, first.endedAt)];
    await running!.promise;
    const clearing: Promise<void> = journal.clearAsync();
    await noting!.promise;
    const seen = [(await journal.listAsync()).length, await journal.contentsAsync(first.id, workspace.pathOf("b.txt"), 100), journal.omissionsOf(first.id)];
    // The undo that runs notes its end only once the period is written.
    go.resolve();
    noted!.resolve();
    const results: readonly IUndoResult[] = await Promise.all(undos);
    await clearing;
    await journal.closeAsync();

    assert.deepEqual(results.map(t => [t.undone, t.refusal]), [[true, null], [false, "Unknown"]]);
    assert.deepEqual([seen, await readFile(workspace.pathOf("b.txt"), "utf8"), await historyOfAsync(workspace)], [[0, null, null], "b2", []]);
  });

  it("changes nothing for an undo that still waits for its folder when undo is switched off", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const journal: SnapshotJournal = journalOf(workspace);
    await journal.openAsync();
    const entry: IJournalEntry = await recordAsync(workspace, journal, "a.txt", "a2");
    const { undoAsync } = FolderSnapshot.prototype;
    let clearing: Promise<void> = Promise.resolve();
    const waiting = vi.spyOn(FolderSnapshot.prototype, "undoAsync").mockImplementationOnce(async function (this: FolderSnapshot, ...given) {
      clearing = journal.clearAsync();
      return await undoAsync.apply(this, given);
    });

    const result: IUndoResult = await journal.undoAsync(entry.id, entry.endedAt);
    await clearing;
    waiting.mockRestore();
    await journal.closeAsync();

    assert.deepEqual([result.undone, result.refusal, await readFile(workspace.pathOf("a.txt"), "utf8"), await historyOfAsync(workspace)], [false, "Unknown", "a2", []]);
  });

  it("lets a command go for good that one clear couldn't remove while another one ended", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const journal: SnapshotJournal = journalOf(workspace);
    await journal.openAsync();
    const entry: IJournalEntry = await recordAsync(workspace, journal, "a.txt", "a2");
    const [removing, fail]: readonly PromiseWithResolvers<void>[] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    steps.before = async (operation, file) => {
      if (operation !== "rm" || !file.endsWith(`${entry.id}.json`))
        return;
      removing!.resolve();
      await fail!.promise;
      throw Object.assign(new Error("EIO: i/o error, unlink"), { code: "EIO" });
    };

    const first: Promise<void> = journal.clearAsync();
    await removing!.promise;
    await journal.clearAsync();
    fail!.resolve();
    await assert.rejects(first);
    steps.before = null;
    await journal.closeAsync();
    const later: SnapshotJournal = journalOf(workspace);
    await later.openAsync();
    const listed: number = (await later.listAsync()).length;
    await later.closeAsync();

    assert.deepEqual([listed, await historyOfAsync(workspace)], [0, []]);
  });

  it("keeps a command that ended while the new period was written, also after a restart", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const journal: SnapshotJournal = journalOf(workspace);
    await journal.openAsync();
    await recordAsync(workspace, journal, "a.txt", "a2");
    const token: string = await journal.beginAsync("terminal", workspace.folder, "make", Date.now());
    await writeFile(workspace.pathOf("b.txt"), "b");
    let ending: Promise<IJournalEntry> | null = null;
    steps.before = async (operation, file) => {
      if (operation === "rename" && path.basename(file) === "period" && ending === null)
        ending = journal.endAsync(token);
    };
    await journal.clearAsync();
    await ending;
    const listed: readonly string[] = (await journal.listAsync()).map(t => t.id);
    steps.before = null;
    await journal.closeAsync();

    const later: SnapshotJournal = journalOf(workspace);
    await later.openAsync();
    const after: readonly string[] = (await later.listAsync()).map(t => t.id);
    await later.closeAsync();

    assert.deepEqual([listed, after, (await historyOfAsync(workspace)).filter(t => !t.startsWith(token))], [[token], [token], []]);
  });

  it.each(["switched off", "too old"])("shows and undoes nothing of a command that an undo couldn't end, once it's %s, and still ends it", async why => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
      let days: number = 14;
      const journal: SnapshotJournal = journalOf(workspace, () => days);
      await journal.openAsync();
      const entry: IJournalEntry = await recordAsync(workspace, journal, "a.txt", "a2");
      const writer: FileHandle = await open(workspace.pathOf("a.txt"), "a");
      let isBroken: boolean = false;
      steps.before = async (operation, file) => {
        if (operation === "rename" && path.basename(file).startsWith("kept-by-undo-")) {
          isBroken = true;
          await writer.appendFile(" and mine");
        }
        if (operation === "link" && isBroken)
          throw new Error("EIO: i/o error, link");
      };
      const told: string[] = [];
      journal.onChanged(t => told.push(t.reasons.join()));
      const refusal: string | null = (await journal.undoAsync(entry.id, entry.endedAt)).refusal;
      if (why === "too old") {
        days = -1;
        await journal.limitAsync();
      }
      else
        await journal.clearAsync();
      const kept: readonly string[] = await historyOfAsync(workspace);
      const text: string = await readFile(path.join(path.dirname(workspace.folder), "journal-history", `${entry.id}.json`), "utf8");
      steps.before = null;

      const seen = [(await journal.listAsync()).length, await journal.contentsAsync(entry.id, workspace.pathOf("a.txt"), 100), journal.omissionsOf(entry.id)];
      const again: string | null = (await journal.undoAsync(entry.id, entry.endedAt)).refusal;
      vi.advanceTimersByTime(60 * 60 * 1_000);
      await vi.waitFor(async () => assert.deepEqual(await historyOfAsync(workspace), []));
      await writer.close();
      await journal.closeAsync();

      assert.deepEqual([refusal, seen, again, told, kept.includes(`${entry.id}.json`)], ["Unfinished", [0, null, null], "Unknown", ["Forgotten"], true]);
      if (why === "switched off")
        assert.equal((JSON.parse(text) as { label: string }).label, "");
      assert.deepEqual([await readdir(workspace.folder), await readFile(workspace.pathOf("a.txt"), "utf8")], [["a.txt"], "a2 and mine"]);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("neither lists, shows nor undoes a command past its days, and removes it within the hour", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
      let days: number = 14;
      const journal: SnapshotJournal = journalOf(workspace, () => days);
      await journal.openAsync();
      const entry: IJournalEntry = await recordAsync(workspace, journal, "a.txt", "a2");
      const forgotten: PromiseWithResolvers<string> = Promise.withResolvers<string>();
      journal.onChanged(t => forgotten.resolve(t.reasons.join()));

      days = -1;
      const listed: number = (await journal.listAsync()).length;
      const contents = await journal.contentsAsync(entry.id, workspace.pathOf("a.txt"), 100);
      const result: IUndoResult = await journal.undoAsync(entry.id, entry.endedAt);
      const before: number = (await historyOfAsync(workspace)).length;
      vi.advanceTimersByTime(60 * 60 * 1_000);
      const reason: string = await forgotten.promise;
      await journal.closeAsync();

      assert.deepEqual([listed, contents, journal.omissionsOf(entry.id), result.refusal, before > 0, reason], [0, null, null, "Unknown", true, "Forgotten"]);
      assert.deepEqual([await historyOfAsync(workspace), await readFile(workspace.pathOf("a.txt"), "utf8")], [[], "a2"]);
    }
    finally {
      vi.useRealTimers();
    }
  });
});

describe("SnapshotBlobs' pack", () => {
  it("compacts to the blobs still kept, which restore as before, and removes the old pack", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "aaaa", "b.txt": "bb" });
    await writeFile(workspace.pathOf("a.txt"), "a2");
    await workspace.baseline.refreshAsync(["a.txt"]);
    const before: readonly string[] = await workspace.packsAsync();

    const isCompacted: boolean = await workspace.blobs.compactAsync(workspace.baseline.keptBlobs());

    assert.deepEqual([isCompacted, workspace.blobs.size, before.length], [true, 4, 1]);
    assert.deepEqual([await workspace.restoredAsync("a.txt"), await workspace.restoredAsync("b.txt")], ["a2", "bb"]);
    assert.equal((await workspace.packsAsync()).some(t => before.includes(t)), false);
  });

  it("keeps the old pack when a new one can't be opened or written", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "aaaa" });
    const packs: readonly string[] = await workspace.packsAsync();
    steps.before = async (operation, file, flags) => {
      if (operation === "open" && flags === "w+" && file.endsWith("-1.pack"))
        throw new Error("ENOSPC: no space left on device, open");
    };
    const unopened: boolean = await workspace.blobs.compactAsync(workspace.baseline.keptBlobs());
    steps.before = null;
    steps.opened = (handle, _, flags) => {
      if (flags === "w+")
        vi.spyOn(handle, "write").mockRejectedValue(new Error("ENOSPC: no space left on device, write"));
    };

    const unwritten: boolean = await workspace.blobs.compactAsync(workspace.baseline.keptBlobs());

    assert.deepEqual([unopened, unwritten, await workspace.packsAsync()], [false, false, packs]);
    assert.equal(await workspace.restoredAsync("a.txt"), "aaaa");
  });
});

describe("SnapshotUndo while files change under it", () => {
  it("leaves every file as it was, writing none again, when it can't write the new content of one", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a", "sub/b.txt": "b" });
    await writeFile(workspace.pathOf("a.txt"), "a2");
    await rm(workspace.pathOf("sub/b.txt"));
    const refresh = await workspace.baseline.refreshAsync(["a.txt", "sub/b.txt"]);
    await UnwritableFolder.closeAsync(workspace.pathOf("sub"));
    let writes: number = 0;
    steps.before = async (operation, file, flags) => {
      if (operation === "open" && file.includes(".noldova-undo-") && flags === "w" && ++writes >= 2)
        throw new Error("EACCES: permission denied, open");
    };

    const outcome = await new SnapshotUndo(workspace.folder, workspace.blobs, removedFilesIn(path.dirname(workspace.folder))).undoAsync([...refresh.changes].sort((x, y) => x.path.localeCompare(y.path)));
    await UnwritableFolder.openAsync(workspace.pathOf("sub"));

    assert.deepEqual([outcome.isUndone, outcome.unwritablePaths], [false, ["sub/b.txt"]]);
    assert.equal(await readFile(workspace.pathOf("a.txt"), "utf8"), "a2");
  });

  it.each([true, false])("undoes a change of a read-only file, or touches no file on a disk that gives none a second name: it does %s", async isUndone => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await writeFile(workspace.pathOf("a.txt"), "a2");
    await chmod(workspace.pathOf("a.txt"), 0o444);
    const refresh = await workspace.baseline.refreshAsync(["a.txt"]);
    const moved: string[] = [];
    steps.before = async (operation, file) => {
      if (operation === "link" && !isUndone)
        throw new Error("ENOTSUP: operation not supported on socket, link");
      if (operation === "rename")
        moved.push(file);
    };

    const outcome = await new SnapshotUndo(workspace.folder, workspace.blobs, removedFilesIn(path.dirname(workspace.folder))).undoAsync(refresh.changes);

    const isWritable: boolean = ((await stat(workspace.pathOf("a.txt"))).mode & 0o200) !== 0;
    assert.deepEqual([outcome.isUndone, isWritable, await readFile(workspace.pathOf("a.txt"), "utf8")], [isUndone, isUndone, isUndone ? "a" : "a2"]);
    assert.deepEqual([await readdir(workspace.folder), moved.length > 0, outcome.unwritablePaths], [["a.txt"], isUndone, isUndone ? [] : ["a.txt"]]);
  });

  /** A folder where a command changed the first files as given, and their undo, the files in the order of their names. */
  async function changedAsync(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string | null>>): Promise<{ readonly workspace: Workspace; readonly undoAsync: () => Promise<UndoOutcome> }> {
    const workspace: Workspace = await Workspace.createAsync(before);
    for (const [name, content] of Object.entries(after))
      await (Object.isNull(content) ? rm(workspace.pathOf(name)) : writeFile(workspace.pathOf(name), content));
    const { changes } = await workspace.baseline.refreshAsync(Object.keys(after));
    const undo: SnapshotUndo = new SnapshotUndo(workspace.folder, workspace.blobs, removedFilesIn(path.dirname(workspace.folder)));
    return { workspace, undoAsync: () => undo.undoAsync([...changes].sort((x, y) => x.path.localeCompare(y.path))) };
  }

  /** Runs `act` once, just before the operation on a file whose path ends so. */
  function once(operation: string, end: string, act: () => Promise<unknown>): void {
    let isDone: boolean = false;
    steps.before = async (now, file) => {
      if (isDone || now !== operation || !file.endsWith(end))
        return;
      isDone = true;
      await act();
    };
  }

  async function contentsAsync(workspace: Workspace): Promise<Readonly<Record<string, string>>> {
    return Object.fromEntries(await Promise.all((await readdir(workspace.folder)).sort().map(async t => [t, await readFile(workspace.pathOf(t), "utf8")] as const)));
  }

  it("gives a file back that another program saved after the last look at it, and undoes nothing", async () => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a", "b.txt": "b" }, { "a.txt": "a2", "b.txt": "b2" });
    once("rename", "-1-b.txt", async () => {
      await rm(workspace.pathOf("b.txt"));
      await writeFile(workspace.pathOf("b.txt"), "mine");
    });

    const outcome: UndoOutcome = await undoAsync();

    assert.deepEqual([outcome.isUndone, outcome.stalePaths], [false, ["b.txt"]]);
    assert.deepEqual(await contentsAsync(workspace), { "a.txt": "a2", "b.txt": "mine" });
  });

  it.each([[{ "a.txt": "a" }, { "a.txt": "a2" }], [{ "a.txt": "a" }, { "a.txt": null }]])("leaves a file another program saved in the moment the name was free: %o then %o", async (before, after) => {
    const { workspace, undoAsync } = await changedAsync(before, after);
    once("link", "a.txt", () => writeFile(workspace.pathOf("a.txt"), "mine"));

    const outcome: UndoOutcome = await undoAsync();

    assert.deepEqual([outcome.isUndone, outcome.stalePaths], [false, ["a.txt"]]);
    assert.deepEqual(await contentsAsync(workspace), { "a.txt": "mine" });
  });

  it("finds what a program wrote into a file it had open while the next file was undone, and gives it back with that", async () => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a", "b.txt": "b" }, { "a.txt": "a2", "b.txt": "b2" });
    const writer: FileHandle = await open(workspace.pathOf("a.txt"), "a");
    once("rename", "-1-b.txt", () => writer.appendFile(" and mine"));

    const outcome: UndoOutcome = await undoAsync();
    await writer.close();

    assert.deepEqual([outcome.isUndone, outcome.stalePaths], [false, ["a.txt"]]);
    assert.deepEqual(await contentsAsync(workspace), { "a.txt": "a2 and mine", "b.txt": "b2" });
  });

  it.each([["in place", false], ["as a new file", true]])("keeps what a program saved %s into a file it had put back, when the way back begins", async (_, isNew) => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a", "b.txt": "b" }, { "a.txt": "a2", "b.txt": "b2" });
    once("rename", "-1-b.txt", async () => {
      if (isNew)
        await rm(workspace.pathOf("a.txt"));
      await writeFile(workspace.pathOf("a.txt"), "mine");
      await writeFile(workspace.pathOf("b.txt"), "b3");
    });

    const outcome: UndoOutcome = await undoAsync();

    assert.deepEqual([outcome.isUndone, outcome.stalePaths], [false, ["b.txt"]]);
    assert.deepEqual(await contentsAsync(workspace), { "a.txt": "mine", "b.txt": "b3" });
  });

  it("keeps both versions when two programs saved the file while it went back, the older one under a name beside it", async () => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a", "b.txt": "b" }, { "a.txt": "a2", "b.txt": "b2" });
    const writer: FileHandle = await open(workspace.pathOf("a.txt"), "a");
    once("rename", "-1-b.txt", async () => {
      await writer.appendFile(" and mine");
      await writeFile(workspace.pathOf("a.txt"), "yours");
      await writeFile(workspace.pathOf("b.txt"), "b3");
    });

    await undoAsync();
    await writer.close();

    assert.deepEqual(await contentsAsync(workspace), { "a.txt": "yours", "b.txt": "b3", "kept-by-undo-a.txt": "a2 and mine" });
  });

  it("leaves a file it can't give its name back for the next start, and says that something is left", async () => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a", "b.txt": "b" }, { "a.txt": "a2", "b.txt": "b2" });
    let isBroken: boolean = false;
    steps.before = async (operation, file) => {
      if (operation === "rename" && file.endsWith("-1-b.txt")) {
        isBroken = true;
        await writeFile(workspace.pathOf("b.txt"), "b3");
      }
      if (operation === "link" && isBroken)
        throw new Error("EIO: i/o error, link");
    };

    const outcome: UndoOutcome = await undoAsync();
    const left: readonly string[] = (await readdir(workspace.folder)).filter(t => t.startsWith("kept-by-undo-"));

    assert.deepEqual([outcome.isUndone, outcome.unfinishedPaths, left.length], [false, ["a.txt", "b.txt"], 3]);
    assert.deepEqual((await Promise.all(left.map(t => readFile(workspace.pathOf(t), "utf8")))).sort(), ["a", "a2", "b3"]);
  });

  it("undoes, and keeps and names what a program still wrote into a file it had open while the others went to the trash", async () => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a" }, { "a.txt": "a2", "made.txt": "made" });
    const writer: FileHandle = await open(workspace.pathOf("a.txt"), "a");
    once("rename", `${path.sep}made.txt`, () => writer.appendFile(" and mine"));

    const outcome: UndoOutcome = await undoAsync();
    await writer.close();

    assert.deepEqual([outcome.isUndone, outcome.unfinishedPaths, outcome.keptPaths], [true, [], ["kept-by-undo-a.txt"]]);
    assert.deepEqual(await contentsAsync(workspace), { "a.txt": "a", "kept-by-undo-a.txt": "a2 and mine" });
  });

  it.each([["before it goes to the store itself", "made1.txt"], ["while the next one goes to the store", "made2.txt"]])("gives a file the command made back with what a program wrote into it %s", async (_, moved) => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a" }, { "a.txt": "a2", "made1.txt": "made", "made2.txt": "made" });
    const writer: FileHandle = await open(workspace.pathOf("made1.txt"), "a");
    once("rename", path.sep + moved, () => writer.appendFile(" and mine"));

    const outcome: UndoOutcome = await undoAsync();
    await writer.close();

    assert.deepEqual([outcome.isUndone, outcome.stalePaths, outcome.unfinishedPaths], [false, ["made1.txt"], []]);
    assert.deepEqual(await contentsAsync(workspace), { "a.txt": "a2", "made1.txt": "made and mine", "made2.txt": "made" });
  });

  it("moves no file the command made out of another folder that came while the one before went to the store", async () => {
    const { workspace, undoAsync } = await changedAsync({}, { "made1.txt": "made", "made2.txt": "made" });
    once("rename", `${path.sep}made1.txt`, async () => {
      await moveAsync(workspace.folder, `${workspace.folder}-moved`);
      await moveAsync(`${workspace.folder}-moved`, workspace.folder);
      const kept: string = (await readdir(workspace.folder)).find(t => t.endsWith("-1-made2.txt"))!;
      steps.before = async (operation, file) => {
        if (operation !== "lstat" || !file.endsWith("made1.txt") || !file.includes("Files removed by undo"))
          return;
        steps.before = null;
        await moveAsync(workspace.folder, `${workspace.folder}-moved`);
        await mkdir(workspace.folder);
        await writeFile(workspace.pathOf(kept), "made");
      };
    });

    const outcome: UndoOutcome = await undoAsync();

    assert.deepEqual([outcome.isUndone, Object.values(await contentsAsync(workspace))], [false, ["made"]]);
  });

  it("puts every file back when it can't look at one of them once all are moved", async () => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a", "b.txt": "b" }, { "a.txt": "a2", "b.txt": "b2" });
    let isMoved: boolean = false;
    let looks: number = 0;
    steps.before = async (operation, file) => {
      isMoved ||= operation === "link" && file === workspace.pathOf("b.txt");
      // The first look compares the bytes, the second one is the last look before the end.
      if (isMoved && operation === "lstat" && file.endsWith("-0-a.txt") && ++looks === 1)
        throw Object.assign(new Error("EIO: i/o error, lstat"), { code: "EIO" });
    };

    const outcome: UndoOutcome = await undoAsync();

    assert.deepEqual([looks > 0, outcome.isUndone, outcome.unwritablePaths, outcome.unfinishedPaths], [true, false, ["a.txt"], []]);
    assert.deepEqual(await contentsAsync(workspace), { "a.txt": "a2", "b.txt": "b2" });
  });

  it("gives a version it keeps a name that can be seen and isn't too long, whatever the file's own name is", async () => {
    const names: readonly string[] = [".config", `${"n".repeat(240)}.txt`];
    for (const name of names) {
      const { workspace, undoAsync } = await changedAsync({ [name]: "a" }, { [name]: "a2" });
      const writer: FileHandle = await open(workspace.pathOf(name), "a");
      once("link", path.sep + name, async () => {
        await writer.appendFile(" and mine");
        await writeFile(workspace.pathOf(name), "yours");
      });

      const outcome: UndoOutcome = await undoAsync();
      await writer.close();

      const kept: string = path.basename(outcome.keptPaths[0]!);
      assert.deepEqual([outcome.unfinishedPaths, kept.startsWith("kept-by-undo-"), name.endsWith(kept.slice("kept-by-undo-".length)), await contentsAsync(workspace)],
        [[], true, true, { [name]: "yours", [kept]: "a2 and mine" }]);
    }
  });

  it("moves no file of another folder that came while it compared a large file", async () => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a" }, { "a.txt": "a2" });
    const old: Date = new Date(Date.now() - 60_000);
    await utimes(workspace.pathOf("a.txt"), old, old);
    let isMoved: boolean = false;
    let isArmed: boolean = false;
    steps.before = async (operation, file) => {
      // The new content is ready, so the next time the file is opened, it's to compare it.
      isArmed ||= operation === "link";
      if (!isArmed || isMoved || operation !== "open" || file !== workspace.pathOf("a.txt"))
        return;
      isMoved = true;
      await moveAsync(workspace.folder, `${workspace.folder}-moved`);
      await mkdir(workspace.folder);
      await writeFile(file, "a2");
    };

    const outcome: UndoOutcome = await undoAsync();

    assert.deepEqual([isMoved, outcome.isUndone, await contentsAsync(workspace)], [true, false, { "a.txt": "a2" }]);
  });

  it("finds a change of the same size whose file has its old time again", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    const old: Date = new Date(Date.now() - 60_000);
    await writeFile(workspace.pathOf("a.txt"), "a2");
    await utimes(workspace.pathOf("a.txt"), old, old);
    const { changes } = await workspace.baseline.refreshAsync(["a.txt"]);
    await writeFile(workspace.pathOf("a.txt"), "a9");
    await utimes(workspace.pathOf("a.txt"), old, old);

    const outcome: UndoOutcome = await new SnapshotUndo(workspace.folder, workspace.blobs, removedFilesIn(path.dirname(workspace.folder))).undoAsync(changes);

    assert.deepEqual([outcome.isUndone, outcome.stalePaths, await contentsAsync(workspace)], [false, ["a.txt"], { "a.txt": "a9" }]);
  });

  it("stops when the folder is replaced while it runs, and leaves the new one as it is", async () => {
    const { workspace, undoAsync } = await changedAsync({ "a.txt": "a", "b.txt": "b" }, { "a.txt": "a2", "b.txt": "b2" });
    let isMoved: boolean = false;
    steps.before = async (operation, file) => {
      if (isMoved || operation !== "lstat" || !file.endsWith("-0-a.txt"))
        return;
      isMoved = true;
      await moveAsync(workspace.folder, `${workspace.folder}-moved`);
      await mkdir(workspace.folder);
      for (const name of ["a.txt", "b.txt"])
        await writeFile(workspace.pathOf(name), `${name[0]}2`);
    };

    const outcome: UndoOutcome = await undoAsync();

    assert.deepEqual([isMoved, outcome.isUndone, await contentsAsync(workspace)], [true, false, { "a.txt": "a2", "b.txt": "b2" }]);
  });

  it("forgets a file it put back that is gone again before it is checked", async () => {
    const workspace: Workspace = await Workspace.createAsync({ "a.txt": "a" });
    await writeFile(workspace.pathOf("a.txt"), "a2");
    const refresh = await workspace.baseline.refreshAsync(["a.txt"]);
    let checks: number = 0;
    steps.before = async (operation, file) => {
      if (operation === "lstat" && file === workspace.pathOf("a.txt") && ++checks === 4)
        await rm(file);
    };

    const outcome = await new SnapshotUndo(workspace.folder, workspace.blobs, removedFilesIn(path.dirname(workspace.folder))).undoAsync(refresh.changes);

    assert.equal(outcome.isUndone, true);
  });
});
