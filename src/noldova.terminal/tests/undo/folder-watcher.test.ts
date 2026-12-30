/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import type { FSWatcher, WatchListener } from "node:fs";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it, vi } from "vitest";

import type { WatchedChanges } from "../../src/undo/models/watched-changes.ts";
import { FolderWatcher } from "../../src/undo/services/folder-watcher.ts";
import { Watch, type WatchSteps } from "../fixtures/watch-steps.fixture.ts";

const steps: WatchSteps = await vi.hoisted(async (): Promise<WatchSteps> => new (await import("../fixtures/watch-steps.fixture.ts")).WatchSteps());

vi.mock("node:fs", async importOriginal => {
  const actual: typeof import("node:fs") = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    watch: (folder: string, options: { recursive: boolean }, listener: WatchListener<string>): FSWatcher => {
      if (folder === steps.failing)
        throw new Error(`ENOSPC: System limit for number of file watchers reached, watch '${folder}'`);
      const watcher: FSWatcher = actual.watch(folder, options, (event, name) => {
        if (!steps.isDelivering)
          return;
        if (Object.isNull(name))
          steps.unnamedEvents++;
        listener(event, name);
      });
      const watch: Watch = new Watch(listener, watcher);
      steps.calls.push(`watch ${folder}`);
      const close: () => void = watcher.close.bind(watcher);
      watcher.close = (): void => {
        watch.isOpen = false;
        close();
      };
      steps.watches.set(folder, watch);
      return watcher;
    }
  };
});

vi.mock("node:fs/promises", async importOriginal => {
  const actual: typeof import("node:fs/promises") = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    writeFile: async (file: string, data: string): Promise<void> => {
      if (steps.isWriteFailing)
        throw new Error(`EACCES: permission denied, open '${file}'`);
      await actual.writeFile(file, data);
      steps.calls.push(`write ${path.dirname(file)}`);
      if (steps.isEchoingSentinels)
        steps.watches.get(path.dirname(file))?.listener("rename", path.basename(file));
    },
    open: async (file: string, flags: number): Promise<FileHandle> => {
      if (steps.isWriteFailing)
        throw new Error(`EACCES: permission denied, open '${file}'`);
      await steps.beforeOpen?.(file);
      const handle: FileHandle = await actual.open(file, flags);
      steps.calls.push(`write ${path.dirname(file)}`);
      if (steps.isEchoingSentinels)
        steps.watches.get(path.dirname(file))?.listener("rename", path.basename(file));
      return handle;
    },
    readdir: (folder: string, options: { withFileTypes: true }) => folder === steps.unlisted
      ? Promise.reject(new Error(`EACCES: permission denied, scandir '${folder}'`))
      : actual.readdir(folder, options)
  };
});

const roots: string[] = [];
const watchers: FolderWatcher[] = [];

class Workspace {
  private static readonly liveAttempts: number = 5;
  private static readonly liveFlushMilliseconds: number = 500;
  public readonly folder: string;
  public readonly watcher: FolderWatcher;

  private constructor(folder: string, watcher: FolderWatcher) {
    this.folder = folder;
    this.watcher = watcher;
  }

  public static async startAsync(platform: NodeJS.Platform, maximumFolders?: number, isLive: boolean = true): Promise<Workspace> {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-watch-"));
    roots.push(root);
    const folder: string = path.join(root, "work");
    for (const name of ["old/c.txt", "d.txt", "src/a/f.txt", "node_modules/x/i.js", ".git/HEAD"]) {
      await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await writeFile(path.join(folder, name), name);
    }
    const watcher: FolderWatcher | null = await FolderWatcher.startAsync(folder, platform, maximumFolders);
    assert.ok(watcher);
    watchers.push(watcher);
    if (isLive)
      await Workspace.liveAsync(watcher);
    return new Workspace(folder, watcher);
  }

  private static async liveAsync(watcher: FolderWatcher): Promise<void> {
    for (let attempt = 0; attempt < Workspace.liveAttempts; attempt++)
      if (await watcher.flushAsync(Workspace.liveFlushMilliseconds)) {
        watcher.takeChanges();
        return;
      }
    assert.fail(`The watch saw none of ${Workspace.liveAttempts} sentinels written after it started.`);
  }

  public pathOf(name: string): string {
    return path.join(this.folder, ...name.split("/"));
  }

  public watched(): readonly string[] {
    return [...steps.watches].filter(([, t]) => t.isOpen).map(([t]) => path.relative(this.folder, t).replaceAll("\\", "/")).filter(t => !t.startsWith("..")).sort();
  }

  public deliver(event: "rename" | "change", ...names: readonly string[]): void {
    for (const name of names)
      this.watchOf("").listener(event, name);
  }

  public static isCovered(changes: WatchedChanges, relativePath: string): boolean {
    const parts: readonly string[] = relativePath.split("/");
    return parts.some((_, k) => changes.paths.includes(parts.slice(0, k + 1).join("/")));
  }

  public watchOf(name: string): Watch {
    const watch: Watch | undefined = steps.watches.get(this.pathOf(name));
    assert.ok(watch);
    return watch;
  }
}

afterEach(async () => {
  for (const watcher of watchers.splice(0))
    await watcher.closeAsync();
  steps.reset();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe.each([["one recursive watch", "win32"], ["a watch per folder", "linux"]] as const)("FolderWatcher with %s", (_, platform) => {
  it.skipIf(platform === "linux" && process.platform === "darwin")("names every path written, renamed and deleted before a flush, a new folder's files included, and never its sentinel, or marks the changes incomplete when the system sends an event without a name", async () => {
    const workspace: Workspace = await Workspace.startAsync(platform);
    const unnamedBefore: number = steps.unnamedEvents;
    await writeFile(workspace.pathOf("a.txt"), "a");
    await mkdir(workspace.pathOf("new/deep"), { recursive: true });
    await writeFile(workspace.pathOf("new/deep/b.txt"), "b");
    await rename(workspace.pathOf("d.txt"), workspace.pathOf("e.txt"));
    await writeFile(workspace.pathOf("src/a/f.txt"), "f2");

    assert.equal(await workspace.watcher.flushAsync(5_000), true);
    const changes: WatchedChanges = workspace.watcher.takeChanges();
    const isUnnamed: boolean = steps.unnamedEvents > unnamedBefore;

    assert.equal(changes.isComplete, !isUnnamed);
    if (!isUnnamed)
      assert.deepEqual(["a.txt", "new/deep/b.txt", "d.txt", "e.txt", "src/a/f.txt"].filter(t => !Workspace.isCovered(changes, t)), []);
    assert.deepEqual(changes.paths.filter(t => t.includes(FolderWatcher.sentinelPrefix)), []);
  });

  it("marks the changes incomplete when the system drops events or the folder's watch fails, until they are taken", async () => {
    const workspace: Workspace = await Workspace.startAsync(platform);

    workspace.watchOf("").listener("change", null);
    const dropped: WatchedChanges = workspace.watcher.takeChanges();
    workspace.watchOf("").watcher.emit("error", new Error("EPERM: operation not permitted, watch"));
    assert.equal(await workspace.watcher.flushAsync(20), false);
    const failed: WatchedChanges = workspace.watcher.takeChanges();

    assert.deepEqual([dropped.isComplete, failed.isComplete, workspace.watcher.takeChanges().isComplete], [false, false, true]);
  });

  it("neither empties nor removes a file that has the name of its mark already", async () => {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-mark-"));
    roots.push(root);
    const watcher: FolderWatcher | null = await FolderWatcher.startAsync(root, "win32");
    watchers.push(watcher!);
    let name: string = String.empty;
    steps.beforeOpen = async file => {
      name = file;
      await writeFile(file, "mine");
    };
    const isFlushed: boolean = await watcher!.flushAsync(200);
    steps.beforeOpen = null;
    const first: string = await readFile(name, "utf8");

    assert.deepEqual([isFlushed, first, await readdir(root)], [false, "mine", [path.basename(name)]]);
  });

  it.runIf(process.platform === "win32")("leaves no mark in the folder when the app is killed before it removes it", async () => {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-mark-"));
    roots.push(root);
    const { promise, resolve } = Promise.withResolvers<string>();
    let output: string = "";
    const program = spawn(process.execPath, [path.join(import.meta.dirname, "../fixtures/interrupted-flush.fixture.ts"), root], { stdio: ["ignore", "pipe", "inherit"] });
    program.stdout.setEncoding("utf8").on("data", (t: string) => output += t);
    program.once("close", () => resolve(output));

    assert.deepEqual([(await promise).startsWith(FolderWatcher.sentinelPrefix), await readdir(root)], [true, []]);
  });

  it("passes over a sentinel it isn't waiting for", async () => {
    const workspace: Workspace = await Workspace.startAsync(platform);

    workspace.watchOf("").listener("change", `${FolderWatcher.sentinelPrefix}other`);

    assert.deepEqual(workspace.watcher.takeChanges().paths.filter(t => t.startsWith(FolderWatcher.sentinelPrefix)), []);
  });

  it("answers that a flush failed, and marks the changes incomplete, when its sentinel isn't seen in time or can't be written", async () => {
    const workspace: Workspace = await Workspace.startAsync(platform);
    steps.isDelivering = false;

    const unseen: boolean = await workspace.watcher.flushAsync(20);
    const unseenChanges: WatchedChanges = workspace.watcher.takeChanges();
    steps.isWriteFailing = true;
    const unwritten: boolean = await workspace.watcher.flushAsync(5_000);

    assert.deepEqual([unseen, unseenChanges.isComplete, unwritten, workspace.watcher.takeChanges().isComplete], [false, false, false, false]);
  });

  it("starts no watch on a folder that doesn't exist", async () => {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-watch-"));
    roots.push(root);

    assert.equal(await FolderWatcher.startAsync(path.join(root, "missing"), platform), null);
  });
});

describe("FolderWatcher on macOS, whose recursive watches share one event stream that a new watch restarts", () => {
  it("writes nothing in the folders it watches, whichever watcher starts", async () => {
    const first: Workspace = await Workspace.startAsync("darwin");
    const closed: Workspace = await Workspace.startAsync("darwin");
    await closed.watcher.closeAsync();
    steps.isEchoingSentinels = true;
    steps.calls.length = 0;
    const second: Workspace = await Workspace.startAsync("darwin");
    const watched: readonly string[] = [`write ${first.folder}`, `write ${closed.folder}`, `watch ${second.folder}`];
    const calls: readonly string[] = steps.calls.slice(0, steps.calls.indexOf(`watch ${second.folder}`) + 1).filter(t => watched.includes(t));

    assert.deepEqual(calls, [`watch ${second.folder}`]);
  });

  it("flushes no other watcher before a watch on Windows and Linux, whose watches don't share a stream", async () => {
    for (const platform of ["win32", "linux"] as const) {
      const first: Workspace = await Workspace.startAsync(platform);
      steps.calls.length = 0;
      await Workspace.startAsync(platform);

      assert.equal(steps.calls.includes(`write ${first.folder}`), false);
    }
  });
});

describe.each(["darwin", "linux"] as const)("FolderWatcher on %s, whose marks have a folder of their own", platform => {
  it("leaves the watched folder's time as it is when it flushes", async () => {
    const workspace: Workspace = await Workspace.startAsync(platform);
    const before: bigint = (await stat(workspace.folder, { bigint: true })).mtimeNs;
    steps.calls.length = 0;

    assert.equal(await workspace.watcher.flushAsync(5_000), true);

    assert.equal((await stat(workspace.folder, { bigint: true })).mtimeNs, before);
    assert.equal(steps.calls.includes(`write ${workspace.folder}`), false);
  });
});

describe.skipIf(process.platform !== "linux")("FolderWatcher on a real Linux, whose watches share one queue", () => {
  it("has seen every write before a flush once the flush ends, in old folders and in ones made just now, with other folders watched too", async () => {
    const workspaces: readonly Workspace[] = [await Workspace.startAsync("linux"), await Workspace.startAsync("linux")];
    const missed: string[] = [];
    for (let k = 0; k < 50; k++)
      for (const workspace of workspaces) {
        await mkdir(workspace.pathOf(`new${k}/deep`), { recursive: true });
        const isMadeSeen: boolean = await workspace.watcher.flushAsync(5_000);
        const made: WatchedChanges = workspace.watcher.takeChanges();
        const names: readonly string[] = [`new${k}/deep/a.txt`, `new${k}/b.txt`, "src/a/f.txt", `top${k}.txt`];
        for (const name of names)
          await writeFile(workspace.pathOf(name), `${k}`);
        const isWrittenSeen: boolean = await workspace.watcher.flushAsync(5_000);
        const written: WatchedChanges = workspace.watcher.takeChanges();
        if (!isMadeSeen || !made.isComplete || !Workspace.isCovered(made, `new${k}/deep`))
          missed.push(`new${k}/deep`);
        if (!isWrittenSeen || !written.isComplete)
          missed.push(`flush ${k}`);
        missed.push(...names.filter(t => !written.paths.includes(t)));
      }

    assert.deepEqual(missed, []);
  });
});

describe("FolderWatcher with a watch per folder", () => {
  beforeEach(() => {
    steps.isDelivering = false;
    steps.isEchoingSentinels = true;
  });

  it("answers that a flush failed, and marks the changes incomplete, each time once the folder's own watch is gone", async () => {
    const workspace: Workspace = await Workspace.startAsync("linux");
    workspace.watchOf("").watcher.emit("error", new Error("EPERM: operation not permitted, watch"));

    const flushes: (readonly [boolean, boolean])[] = [];
    for (let k = 0; k < 2; k++)
      flushes.push([await workspace.watcher.flushAsync(5_000), workspace.watcher.takeChanges().isComplete]);

    assert.deepEqual(flushes, [[false, false], [false, false]]);
  });

  it("watches every folder, .git's and node_modules' too, and follows folders added and removed", async () => {
    const workspace: Workspace = await Workspace.startAsync("linux");
    const started: readonly string[] = workspace.watched();
    await mkdir(workspace.pathOf("new/deep"), { recursive: true });
    await mkdir(workspace.pathOf("new/dist"));
    await rm(workspace.pathOf("old"), { recursive: true });
    workspace.deliver("rename", "new", "old", "node_modules");
    workspace.deliver("change", "d.txt");
    await workspace.watcher.flushAsync(5_000);

    assert.deepEqual([started, workspace.watched()], [["", ".git", "node_modules", "node_modules/x", "old", "src", "src/a"],
      ["", ".git", "new", "new/deep", "new/dist", "node_modules", "node_modules/x", "src", "src/a"]]);
    assert.equal(workspace.watcher.isTooLarge, false);
  });

  it("stops watching and counts the folder too large once it has more folders than it watches, at its start or as folders are added", async () => {
    const over: Workspace = await Workspace.startAsync("linux", 6, false);
    const overWatched: readonly string[] = over.watched();
    await over.watcher.closeAsync();
    const workspace: Workspace = await Workspace.startAsync("linux", 7);
    const started: readonly string[] = workspace.watched();

    await mkdir(workspace.pathOf("new"));
    workspace.deliver("rename", "new");
    await workspace.watcher.flushAsync(5_000);

    const after: readonly [boolean, readonly string[], boolean] = [workspace.watcher.isTooLarge, workspace.watched(), workspace.watcher.takeChanges().isComplete];
    await mkdir(workspace.pathOf("later"));
    workspace.deliver("rename", "later");
    await workspace.watcher.closeAsync();

    assert.deepEqual([over.watcher.isTooLarge, overWatched, started.length], [true, [], 7]);
    assert.deepEqual(after, [true, [], false]);
    assert.deepEqual([...steps.watches.keys()].filter(t => t.endsWith("later")), []);
  });

  it("watches a folder again when its watch fails, and names the folder as changed", async () => {
    const workspace: Workspace = await Workspace.startAsync("linux");
    const lost: Watch = workspace.watchOf("src");

    lost.watcher.emit("error", new Error("EPERM: operation not permitted, watch"));
    await workspace.watcher.flushAsync(5_000);
    const changes: WatchedChanges = workspace.watcher.takeChanges();

    assert.deepEqual([lost.isOpen, workspace.watchOf("src").isOpen, workspace.watched()], [false, true, ["", ".git", "node_modules", "node_modules/x", "old", "src", "src/a"]]);
    assert.deepEqual([changes.paths.includes("src"), changes.isComplete], [true, true]);
  });

  it("marks the changes incomplete when a new folder can't be watched", async () => {
    const workspace: Workspace = await Workspace.startAsync("linux");
    steps.failing = workspace.pathOf("new");

    await mkdir(workspace.pathOf("new"));
    workspace.deliver("rename", "new");
    await workspace.watcher.flushAsync(5_000);

    assert.equal(workspace.watcher.takeChanges().isComplete, false);
  });

  it("watches a new folder it can't list, and none below it", async () => {
    const workspace: Workspace = await Workspace.startAsync("linux");
    steps.unlisted = workspace.pathOf("new");

    await mkdir(workspace.pathOf("new/deep"), { recursive: true });
    workspace.deliver("rename", "new");
    await workspace.watcher.flushAsync(5_000);

    assert.deepEqual([workspace.watched(), workspace.watcher.takeChanges().isComplete], [["", ".git", "new", "node_modules", "node_modules/x", "old", "src", "src/a"], true]);
  });

  it("starts no watch on a folder it learns of after it closed", async () => {
    const workspace: Workspace = await Workspace.startAsync("linux");
    await mkdir(workspace.pathOf("new"));

    workspace.deliver("rename", "new");
    await workspace.watcher.closeAsync();

    assert.deepEqual(workspace.watched(), []);
  });
});
