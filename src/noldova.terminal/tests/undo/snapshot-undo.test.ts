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
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";

import type { BaselineRefresh } from "../../src/undo/models/baseline-refresh.ts";
import type { SnapshotChange } from "../../src/undo/models/snapshot-change.ts";
import { FolderBaseline } from "../../src/undo/services/folder-baseline.ts";
import { SnapshotBlobs } from "../../src/undo/services/snapshot-blobs.ts";
import { SnapshotUndo } from "../../src/undo/services/snapshot-undo.ts";

const roots: string[] = [];
const stores: SnapshotBlobs[] = [];

class Workspace {
  public readonly folder: string;
  public readonly baseline: FolderBaseline;
  public readonly undo: SnapshotUndo;

  private constructor(folder: string, baseline: FolderBaseline, undo: SnapshotUndo) {
    this.folder = folder;
    this.baseline = baseline;
    this.undo = undo;
  }

  public static async createAsync(files: Readonly<Record<string, string>>, maximumFiles: number = 100, maximumFileBytes: bigint = 1024n): Promise<Workspace | null> {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-undo-"));
    roots.push(root);
    const folder: string = path.join(root, "work");
    for (const [name, content] of Object.entries(files))
      await Workspace.writeAt(folder, name, content);
    const blobs: SnapshotBlobs = await SnapshotBlobs.openAsync(path.join(root, "blobs"));
    stores.push(blobs);
    const baseline: FolderBaseline | null = await FolderBaseline.buildAsync(folder, blobs, maximumFiles, maximumFileBytes, Number.MAX_SAFE_INTEGER, FolderBaseline.walkMilliseconds, new AbortController().signal);
    return Object.isNull(baseline) ? null : new Workspace(folder, baseline, new SnapshotUndo(folder, blobs, removedFilesIn(root)));
  }

  public async writeAsync(name: string, content: string): Promise<void> {
    await Workspace.writeAt(this.folder, name, content);
  }

  public async readAsync(name: string): Promise<string | null> {
    try {
      return await readFile(path.join(this.folder, name), "utf8");
    }
    catch {
      return null;
    }
  }

  public async describeRefreshAsync(paths: readonly string[]): Promise<readonly string[]> {
    const refresh: BaselineRefresh = await this.baseline.refreshAsync(paths);
    return [...Workspace.describeChanges(refresh.changes), ...refresh.tooLargeChanges.map(t => `${t.change} ${t.path}`), ...refresh.linkPaths.map(t => `link ${t}`)];
  }

  public static async startAsync(files: Readonly<Record<string, string>>): Promise<Workspace> {
    const workspace: Workspace | null = await Workspace.createAsync(files);
    assert.ok(workspace);
    return workspace;
  }

  public static describeChanges(changes: readonly SnapshotChange[]): readonly string[] {
    return changes.map(t => `${Object.isNull(t.before) ? "created" : Object.isNull(t.after) ? "deleted" : "modified"} ${t.path}`).sort();
  }

  public pathOf(name: string): string {
    return path.join(this.folder, name);
  }

  private static async writeAt(folder: string, name: string, content: string): Promise<void> {
    const file: string = path.join(folder, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

afterEach(async () => {
  for (const store of stores.splice(0))
    await store.closeAsync();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe("FolderBaseline", () => {
  it("keeps every file but .git's, node_modules' and what .gitignore ignores, and refuses a folder over its file limit", async () => {
    const workspace: Workspace = await Workspace.startAsync({ "a.txt": "a", "src/b.txt": "b", "node_modules/x/i.js": "x", ".git/HEAD": "ref", "dist/out.js": "o",
      ".gitignore": "dist/\n" });

    assert.deepEqual(["a.txt", "src/b.txt", ".gitignore", "dist/out.js", ".git/HEAD"].map(t => Object.isNull(workspace.baseline.entryOf(t))),
      [false, false, false, true, true]);
    assert.equal(workspace.baseline.size, 3);
    assert.equal(await Workspace.createAsync({ "1": "1", "2": "2", "3": "3" }, 2), null);
  });

  it("finds the files a command created, changed and deleted from the paths that changed, a whole folder's included", async () => {
    const workspace: Workspace = await Workspace.startAsync({ "a.txt": "a", "b.txt": "b", "old/c.txt": "c", "old/d/e.txt": "e", "same.txt": "s" });
    await workspace.writeAsync("a.txt", "a2");
    await rm(workspace.pathOf("b.txt"));
    await rm(workspace.pathOf("old"), { recursive: true });
    await workspace.writeAsync("new/f.txt", "f");

    const refresh = await workspace.baseline.refreshAsync(["a.txt", "b.txt", "old", "new", "same.txt", "gone.txt"]);

    assert.deepEqual(Workspace.describeChanges(refresh.changes), ["created new/f.txt", "deleted b.txt", "deleted old/c.txt", "deleted old/d/e.txt", "modified a.txt"]);
    assert.deepEqual([refresh.skippedPaths, refresh.tooLargeChanges, refresh.linkPaths], [[], [], []]);
    assert.deepEqual(Workspace.describeChanges((await workspace.baseline.refreshAsync(["a.txt", "new"])).changes), []);
  });

  it("names a changed path in a skipped folder, a link, a link inside a changed folder, and a file over the size limit, and keeps none of them", async () => {
    const workspace: Workspace = await Workspace.startAsync({ "a.txt": "a", "src/b.txt": "b" });
    await workspace.writeAsync("node_modules/x.js", "x");
    await workspace.writeAsync("big.bin", "b".repeat(2048));
    await symlink(workspace.pathOf("src"), workspace.pathOf("link"), "junction");
    await symlink(workspace.pathOf("src"), workspace.pathOf("src/inner"), "junction");

    const refresh = await workspace.baseline.refreshAsync(["node_modules\\x.js", "big.bin", "link", "src"]);

    assert.deepEqual(Workspace.describeChanges(refresh.changes), []);
    assert.deepEqual([refresh.skippedPaths, [...refresh.linkPaths].sort(), refresh.tooLargeChanges.map(t => `${t.change} ${t.path}`)],
      [["node_modules/x.js"], ["link", "src/inner"], ["Created big.bin"]]);
    assert.equal(workspace.baseline.entryOf("big.bin"), null);
  });

  it("lists a file over the size limit as changed, shrunk under it, grown over it and deleted, not when it is untouched, and a link as made and removed", async () => {
    const workspace: Workspace = await Workspace.startAsync({ "big.bin": "b".repeat(2048) });
    const steps: (readonly string[])[] = [];

    steps.push(await workspace.describeRefreshAsync(["big.bin"]));
    await workspace.writeAsync("big.bin", "c".repeat(3000));
    steps.push(await workspace.describeRefreshAsync(["big.bin", "link"]));
    await workspace.writeAsync("big.bin", "small");
    steps.push(await workspace.describeRefreshAsync(["big.bin", "link"]));
    const shrunk: boolean = !Object.isNull(workspace.baseline.entryOf("big.bin"));
    await workspace.writeAsync("big.bin", "d".repeat(2048));
    steps.push(await workspace.describeRefreshAsync(["big.bin", "link"]));
    await rm(workspace.pathOf("big.bin"));
    steps.push(await workspace.describeRefreshAsync(["big.bin", "link"]));
    await symlink(workspace.folder, workspace.pathOf("link"), "junction");
    steps.push(await workspace.describeRefreshAsync(["big.bin", "link"]));
    await rm(workspace.pathOf("link"));
    steps.push(await workspace.describeRefreshAsync(["big.bin", "link"]));

    assert.deepEqual(steps, [[], ["Modified big.bin"], ["Modified big.bin"], ["Modified big.bin"], ["Deleted big.bin"], ["link link"], ["link link"]]);
    assert.equal(shrunk, true);
  });
});

describe("SnapshotUndo", () => {
  it("puts back what a command changed: a changed file's content, a deleted file, and removes a created one", async () => {
    const workspace: Workspace = await Workspace.startAsync({ "a.txt": "a", "b/b.txt": "b" });
    await workspace.writeAsync("a.txt", "a2");
    await rm(workspace.pathOf("b"), { recursive: true });
    await workspace.writeAsync("c.txt", "c");
    const refresh = await workspace.baseline.refreshAsync(["a.txt", "b", "c.txt"]);

    const outcome = await workspace.undo.undoAsync(refresh.changes);

    assert.deepEqual([outcome.isUndone, outcome.stalePaths, outcome.unwritablePaths], [true, [], []]);
    assert.deepEqual([await workspace.readAsync("a.txt"), await workspace.readAsync("b/b.txt"), await workspace.readAsync("c.txt")], ["a", "b", null]);
  });

  it("refuses, writing nothing, when a file changed after the command ended, naming it, but not one that is again as before the command", async () => {
    const workspace: Workspace = await Workspace.startAsync({ "a.txt": "a", "b.txt": "b" });
    await workspace.writeAsync("a.txt", "a2");
    await workspace.writeAsync("b.txt", "b2");
    await rm(workspace.pathOf("b.txt"));
    await workspace.writeAsync("c.txt", "c");
    const refresh = await workspace.baseline.refreshAsync(["a.txt", "b.txt", "c.txt"]);
    await workspace.writeAsync("a.txt", "a3 later");
    await workspace.writeAsync("b.txt", "b3 later");
    await rm(workspace.pathOf("c.txt"));

    const outcome = await workspace.undo.undoAsync(refresh.changes);

    assert.deepEqual([outcome.isUndone, [...outcome.stalePaths].sort(), outcome.unwritablePaths], [false, ["a.txt", "b.txt"], []]);
    assert.deepEqual([await workspace.readAsync("a.txt"), await workspace.readAsync("b.txt"), await workspace.readAsync("c.txt")], ["a3 later", "b3 later", null]);
  });

  it("undoes two commands that changed the same file, the newer one first, and finishes an undo that was done in part", async () => {
    const workspace: Workspace = await Workspace.startAsync({ "a.txt": "a", "b.txt": "b" });
    await workspace.writeAsync("a.txt", "a2");
    const first = await workspace.baseline.refreshAsync(["a.txt"]);
    await workspace.writeAsync("a.txt", "a3 longer");
    await workspace.writeAsync("b.txt", "b2");
    const second = await workspace.baseline.refreshAsync(["a.txt", "b.txt"]);
    await workspace.writeAsync("b.txt", "b");

    const newer = await workspace.undo.undoAsync(second.changes);
    const older = await workspace.undo.undoAsync(first.changes);

    assert.deepEqual([newer.isUndone, older.isUndone], [true, true]);
    assert.deepEqual([await workspace.readAsync("a.txt"), await workspace.readAsync("b.txt")], ["a", "b"]);
    assert.deepEqual((await readdir(workspace.folder)).sort(), ["a.txt", "b.txt"]);
  });

  it("puts every file it wrote back as the command left it when one can't be written, naming that one", async context => {
    const workspace: Workspace = await Workspace.startAsync({ "a.txt": "a", "sub/b.txt": "b" });
    await rm(workspace.pathOf("a.txt"));
    await rm(workspace.pathOf("sub/b.txt"));
    const refresh = await workspace.baseline.refreshAsync(["a.txt", "sub/b.txt"]);
    const ordered: readonly SnapshotChange[] = [...refresh.changes].sort((x, y) => x.path.localeCompare(y.path));
    context.skip(!await UnwritableFolder.closeAsync(workspace.pathOf("sub")), "This account writes past access rules.");

    const outcome = await workspace.undo.undoAsync(ordered);
    await UnwritableFolder.openAsync(workspace.pathOf("sub"));

    assert.deepEqual([outcome.isUndone, outcome.stalePaths, outcome.unwritablePaths], [false, [], ["sub/b.txt"]]);
    assert.equal(await workspace.readAsync("a.txt"), null);
  });
});
