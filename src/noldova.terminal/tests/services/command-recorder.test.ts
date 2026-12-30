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
import type { FSWatcher, WatchListener } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { Resources as ProtocolResources, TerminalCommandRecorded, TerminalCommandStart, type TerminalChangeDiff, type TerminalCommandChanges,
  type TerminalUndoResult } from "@noldova/terminal.protocol";
import { afterEach, describe, it, vi } from "vitest";

import { CommandRecorder } from "../../src/services/command-recorder.ts";
import { FileCloner } from "../../src/undo/services/file-cloner.ts";
import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import { FakeModuleLog } from "../fixtures/fake-runtime-part-context.fixture.ts";
import type { OpenWatches } from "../fixtures/open-watches.fixture.ts";

import { UndoFolders } from "../../src/undo/services/undo-folders.ts";

const steps: OpenWatches = await vi.hoisted(async (): Promise<OpenWatches> => new (await import("../fixtures/open-watches.fixture.ts")).OpenWatches());

vi.mock("node:fs", async importOriginal => {
  const actual: typeof import("node:fs") = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    watch: (folder: string, options: { recursive: boolean }, listener: WatchListener<string>): FSWatcher => {
      steps.listeners.set(folder, listener);
      return actual.watch(folder, options, listener);
    }
  };
});

const roots: string[] = [];
const recorders: CommandRecorder[] = [];

class Shells {
  public readonly folder: string;
  public readonly home: string;
  public readonly store: string;
  public hasRoom: boolean = true;
  public isOn: boolean = true;
  public readonly log: FakeModuleLog = new FakeModuleLog();
  public readonly recorded: TerminalCommandRecorded[] = [];
  public readonly recorder: CommandRecorder;
  private readonly journal: SnapshotJournal;

  private constructor(folder: string, store: string, entriesPerFolder: number, maximumFileBytes: bigint) {
    this.folder = folder;
    this.home = path.join(path.dirname(folder), "home");
    this.store = store;
    this.journal = new SnapshotJournal(store, process.platform, removedFilesIn(path.dirname(store)), 20_000, maximumFileBytes, entriesPerFolder,
      undefined, undefined, undefined, undefined, new FileCloner("win32"));
    this.recorder = new CommandRecorder(this.journal, new UndoFolders(this.home, process.platform, process.env), () => this.isOn, this.log, t => this.recorded.push(t), () => this.hasRoom);
    recorders.push(this.recorder);
  }

  public static async createAsync(files: Readonly<Record<string, string>>, entriesPerFolder: number = 50, maximumFileBytes: bigint = 256n * 1024n * 1024n): Promise<Shells> {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-recorder-"));
    roots.push(root);
    const folder: string = path.join(root, "work");
    await mkdir(folder);
    for (const [name, content] of Object.entries(files))
      await writeFile(path.join(folder, name), content);
    return new Shells(folder, path.join(root, "store"), entriesPerFolder, maximumFileBytes);
  }

  public async catchUpAsync(sessionId: string): Promise<void> {
    this.recorder.catchUp(sessionId);
    await this.journal.catchUpAsync(this.folder);
  }

  public async moveToAsync(sessionId: string, folder: string): Promise<void> {
    this.recorder.moveTo(sessionId, folder);
    await this.journal.prepareAsync(folder);
  }

  public async diffOfAsync(sessionId: string, entryId: string, name: string): Promise<string | null> {
    const found: TerminalChangeDiff | null = await this.recorder.diffAsync(sessionId, entryId, this.pathOf(name));
    return Object.isNull(found) ? null
      : `${found.before ?? "none"} > ${found.after ?? "none"}${found.isBinary ? ", binary" : ""}${found.isTooLarge ? ", too large" : ""}`;
  }

  public pathOf(name: string): string {
    return path.join(this.folder, name);
  }

  public async packsAsync(): Promise<number> {
    return (await readdir(this.store, { recursive: true })).filter(t => t.endsWith(".pack")).length;
  }

  public start(sessionId: string, offset: number, line: string | null = "a command"): TerminalCommandStart {
    return new TerminalCommandStart(sessionId, offset, Date.now() - 60_000, line);
  }

  public async recordAsync(sessionId: string, offset: number, command: () => Promise<void>, line: string | null = "a command"): Promise<TerminalCommandRecorded> {
    const before: number = this.recorded.length;
    let stop: () => void = () => undefined;
    const begun: Promise<void> = new Promise<void>(resolve => {
      stop = this.journal.onChanged(() => resolve());
    });
    this.recorder.begin(this.start(sessionId, offset, line));
    await begun;
    stop();
    await command();
    this.recorder.end(sessionId);
    return vi.waitFor(() => {
      const recorded: TerminalCommandRecorded | undefined = this.recorded[before];
      assert.ok(recorded);
      return recorded;
    }, { timeout: 10_000 });
  }
}

afterEach(async () => {
  for (const recorder of recorders.splice(0))
    await recorder.closeAsync();
  steps.clear();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe("CommandRecorder", () => {
  it("records a command between its start and end in the shell's folder, and gives its changes and diffs to that shell only", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a", "b.bin": "b", "c.txt": "c" });
    await shells.moveToAsync("s1", shells.folder);

    const recorded: TerminalCommandRecorded = await shells.recordAsync("s1", 42, async () => {
      await writeFile(shells.pathOf("a.txt"), "a2");
      await writeFile(shells.pathOf("b.bin"), Buffer.from([98, 0, 98]));
      await rm(shells.pathOf("c.txt"));
      await writeFile(shells.pathOf("big.txt"), "d".repeat(ProtocolResources.maximumDiffLength + 1));
    });
    const changes: TerminalCommandChanges | null = await shells.recorder.changesAsync("s1", recorded.entryId);

    assert.deepEqual([recorded.sessionId, recorded.offset, recorded.isUndoable, recorded.reasons, recorded.changeCount], ["s1", 42, true, [], 4]);
    assert.deepEqual(changes?.changes.map(t => [t.change, t.path]), [
      ["Modified", shells.pathOf("a.txt")], ["Modified", shells.pathOf("b.bin")], ["Created", shells.pathOf("big.txt")], ["Deleted", shells.pathOf("c.txt")]
    ].sort((x, y) => String(x[1]).localeCompare(String(y[1]))));
    assert.deepEqual([changes?.folder, changes?.cutChanges], [shells.folder, 0]);
    assert.deepEqual([await shells.diffOfAsync("s1", recorded.entryId, "a.txt"), await shells.diffOfAsync("s1", recorded.entryId, "b.bin"),
      await shells.diffOfAsync("s1", recorded.entryId, "c.txt"), await shells.diffOfAsync("s1", recorded.entryId, "big.txt")],
    ["a > a2", "none > none, binary", "c > none", "none > none, too large"]);
    assert.deepEqual([await shells.diffOfAsync("s1", recorded.entryId, "unchanged.txt"), await shells.diffOfAsync("s2", recorded.entryId, "a.txt"), await shells.recorder.changesAsync("s2", recorded.entryId),
      await shells.recorder.changesAsync("s1", "unknown")], [null, null, null, null]);
  });

  it("records a command in the folder it started in when its shell moves to another folder while it runs", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    const other: string = path.join(path.dirname(shells.folder), "other");
    await mkdir(other);
    await shells.moveToAsync("s1", shells.folder);

    const recorded: TerminalCommandRecorded = await shells.recordAsync("s1", 7, async () => {
      await writeFile(shells.pathOf("a.txt"), "a2");
      await shells.moveToAsync("s1", other);
    });
    const changes: TerminalCommandChanges | null = await shells.recorder.changesAsync("s1", recorded.entryId);

    assert.deepEqual([recorded.isUndoable, recorded.changeCount, changes?.folder, changes?.changes.map(t => t.path)], [true, 1, shells.folder, [shells.pathOf("a.txt")]]);
  });

  it("undoes its shell's recorded command, sends the command again as undone with its line, and refuses another shell's, an unknown one and a second undo", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    await shells.moveToAsync("s1", shells.folder);
    const recorded: TerminalCommandRecorded = await shells.recordAsync("s1", 42, () => writeFile(shells.pathOf("a.txt"), "a2"));

    const otherShells: TerminalUndoResult = await shells.recorder.undoAsync("s2", recorded.entryId);
    const unknown: TerminalUndoResult = await shells.recorder.undoAsync("s1", "unknown");
    const undone: TerminalUndoResult = await shells.recorder.undoAsync("s1", recorded.entryId);
    const again: TerminalUndoResult = await shells.recorder.undoAsync("s1", recorded.entryId);

    assert.deepEqual([otherShells.refusal, unknown.refusal, again.refusal], ["Unknown", "Unknown", "AlreadyUndone"]);
    assert.deepEqual([undone.isUndone, undone.refusal, undone.paths, undone.cutPaths, await readFile(shells.pathOf("a.txt"), "utf8")],
      [true, null, [shells.pathOf("a.txt")], 0, "a"]);
    assert.deepEqual(shells.recorded.map(t => [t.entryId, t.offset, t.isUndoable, t.isUndone, t.reasons, t.changeCount, t.command]), [
      [recorded.entryId, 42, true, false, [], 1, "a command"], [recorded.entryId, 42, false, true, [], 1, "a command"]
    ]);
  });

  it("refuses a stale undo naming the file changed since, writing nothing, and still undoes it once the folder's events are lost and the file is as the command left it", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    await shells.moveToAsync("s1", shells.folder);
    const recorded: TerminalCommandRecorded = await shells.recordAsync("s1", 7, () => writeFile(shells.pathOf("a.txt"), "a2"));
    await writeFile(shells.pathOf("a.txt"), "a3");

    const stale: TerminalUndoResult = await shells.recorder.undoAsync("s1", recorded.entryId);
    const listener: WatchListener<string> | undefined = steps.listeners.get(shells.folder);
    assert.ok(listener);
    listener("change", null);
    await shells.catchUpAsync("s1");
    const left: string = await readFile(shells.pathOf("a.txt"), "utf8");
    await writeFile(shells.pathOf("a.txt"), "a2");
    const undone: TerminalUndoResult = await shells.recorder.undoAsync("s1", recorded.entryId);

    assert.deepEqual([stale.isUndone, stale.refusal, stale.paths, left], [false, "Stale", [shells.pathOf("a.txt")], "a3"]);
    assert.deepEqual([undone.isUndone, await readFile(shells.pathOf("a.txt"), "utf8")], [true, "a"]);
  });

  it("counts the links a command changed and names the first, and gives empty groups for files too large to keep or unreadable", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    await shells.moveToAsync("s1", shells.folder);

    const recorded: TerminalCommandRecorded = await shells.recordAsync("s1", 1, async () => {
      await symlink(shells.folder, shells.pathOf("z-link"), "junction");
      await symlink(shells.folder, shells.pathOf("b-link"), "junction");
    });
    const changes: TerminalCommandChanges | null = await shells.recorder.changesAsync("s1", recorded.entryId);

    assert.deepEqual([recorded.reasons, recorded.changeCount, changes?.links.toJson(), changes?.tooLarge.toJson(), changes?.unreadable.toJson()],
      [["Links"], 0, { count: 2, path: shells.pathOf("b-link") }, { count: 0, path: null }, { count: 0, path: null }]);
  });

  it("counts the files a command changed that were too large to keep, and names the first, among its changes", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" }, 50, 1024n);
    await shells.moveToAsync("s1", shells.folder);

    const recorded: TerminalCommandRecorded = await shells.recordAsync("s1", 1, async () => {
      await writeFile(shells.pathOf("z.bin"), "z".repeat(2048));
      await writeFile(shells.pathOf("b.bin"), "b".repeat(2048));
    });
    const changes: TerminalCommandChanges | null = await shells.recorder.changesAsync("s1", recorded.entryId);

    assert.deepEqual([recorded.reasons, recorded.changeCount, changes?.tooLarge.toJson(), changes?.links.toJson(), changes?.unreadable.toJson()],
      [["FileTooLarge"], 2, { count: 2, path: shells.pathOf("b.bin") }, { count: 0, path: null }, { count: 0, path: null }]);
  });

  it("keeps no copies while the disk is almost full, still undoes what it kept before, and records again once there is room", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    await shells.moveToAsync("s1", shells.folder);
    const before: TerminalCommandRecorded = await shells.recordAsync("s1", 1, () => writeFile(shells.pathOf("a.txt"), "a2"));

    shells.hasRoom = false;
    shells.recorder.renew();
    await vi.waitFor(async () => assert.equal(await shells.packsAsync(), 0), { timeout: 10_000 });
    shells.recorder.begin(shells.start("s1", 2));
    shells.recorder.end("s1");
    const undone: TerminalUndoResult = await shells.recorder.undoAsync("s1", before.entryId);
    const left: string = await readFile(shells.pathOf("a.txt"), "utf8");
    shells.hasRoom = true;
    shells.recorder.renew();
    await vi.waitFor(async () => assert.equal(await shells.packsAsync(), 1), { timeout: 10_000 });
    await shells.moveToAsync("s1", shells.folder);
    const after: TerminalCommandRecorded = await shells.recordAsync("s1", 3, () => writeFile(shells.pathOf("a.txt"), "a3"));

    assert.deepEqual([shells.recorded[1]?.isUndoable, shells.recorded[1]?.reasons], [false, ["DiskFull"]]);
    assert.deepEqual([undone.isUndone, left, after.isUndoable, after.changeCount], [true, "a", true, 1]);
  });

  it("follows the shell's folder, drops the one it left, catches up at its prompt, ignores marks it can't place, and ends a closed shell's command", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    const other: string = path.join(path.dirname(shells.folder), "other");
    await mkdir(other);
    shells.recorder.moveTo("s1", other);
    await shells.moveToAsync("s1", shells.folder);
    shells.recorder.catchUp("s1");
    shells.recorder.catchUp("unknown");
    shells.recorder.begin(shells.start("unknown", 0));
    shells.recorder.end("unknown");

    shells.recorder.begin(new TerminalCommandStart("s1", 7, Date.now() - 60_000, null));
    shells.recorder.begin(shells.start("s1", 9));
    await writeFile(shells.pathOf("a.txt"), "a2");
    shells.recorder.catchUp("s1");
    shells.recorder.forget("s1");
    shells.recorder.end("s1");
    await vi.waitFor(() => assert.equal(shells.recorded.length, 1), { timeout: 10_000 });

    await shells.recorder.closeAsync();
    recorders.splice(0);

    assert.deepEqual([shells.recorded[0]?.offset, shells.recorded[0]?.changeCount, await shells.packsAsync()], [7, 1, 0]);
    assert.deepEqual(shells.log.messages, []);
  });

  it("sends at most the protocol's number of changes and counts the rest, and forgets an entry the journal dropped", async () => {
    const shells: Shells = await Shells.createAsync({}, 1);
    await shells.moveToAsync("s1", shells.folder);

    const many: TerminalCommandRecorded = await shells.recordAsync("s1", 0, async () => {
      for (let i = 0; i <= ProtocolResources.maximumCommandChanges; i++)
        await writeFile(shells.pathOf(`f${i}.txt`), "f");
    });
    const changes: TerminalCommandChanges | null = await shells.recorder.changesAsync("s1", many.entryId);
    await shells.recordAsync("s1", 1, () => writeFile(shells.pathOf("f0.txt"), "g"));

    assert.deepEqual([changes?.changes.length, changes?.cutChanges], [ProtocolResources.maximumCommandChanges, 1]);
    assert.equal(await shells.recorder.changesAsync("s1", many.entryId), null);
  });

  it("keeps no snapshot of the home folder, a folder that holds it, or a root, and still sends their commands as not undoable, with no changes", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    await mkdir(path.join(shells.home, "project"), { recursive: true });
    const folders: readonly string[] = [shells.home, path.dirname(shells.home), path.parse(shells.home).root];

    for (const [index, folder] of folders.entries()) {
      shells.recorder.moveTo(`s${index}`, folder);
      shells.recorder.begin(shells.start(`s${index}`, 0));
      shells.recorder.catchUp(`s${index}`);
      shells.recorder.end(`s${index}`);
    }
    await shells.moveToAsync("s9", path.join(shells.home, "project"));
    const recorded: TerminalCommandRecorded = await shells.recordAsync("s9", 7, () => writeFile(path.join(shells.home, "project", "b.txt"), "b"));
    await shells.recorder.closeAsync();

    const untracked: readonly TerminalCommandRecorded[] = shells.recorded.slice(0, 3);
    assert.deepEqual(shells.recorded.map(t => t.sessionId), ["s0", "s1", "s2", "s9"]);
    assert.deepEqual(untracked.map(t => [t.offset, t.isUndoable, t.reasons, t.changeCount, t.isUndone, t.command]),
      folders.map(() => [0, false, ["FolderNotRecorded"], 0, false, "a command"]));
    assert.equal(new Set(untracked.map(t => t.entryId)).size, 3);
    assert.deepEqual([recorded.changeCount, await shells.recorder.changesAsync("s0", untracked[0]?.entryId ?? "")], [1, null]);
    assert.deepEqual((await readdir(shells.store)).length, 1);
  });

  it("keeps no snapshot of a command an admin shell runs and sends it as not undoable since it ran as root, until the shell is no longer elevated", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    await shells.moveToAsync("s1", shells.folder);

    shells.recorder.elevate("s1", true);
    shells.recorder.elevate("unknown", true);
    shells.recorder.begin(shells.start("s1", 3));
    await writeFile(shells.pathOf("b.txt"), "b");
    shells.recorder.elevate("s1", false);
    shells.recorder.end("s1");
    await shells.catchUpAsync("s1");
    const plain: TerminalCommandRecorded = await shells.recordAsync("s1", 9, () => writeFile(shells.pathOf("c.txt"), "c"));
    await shells.recorder.closeAsync();

    const elevated: TerminalCommandRecorded | undefined = shells.recorded[0];
    assert.ok(elevated);
    assert.deepEqual([elevated.offset, elevated.isUndoable, elevated.reasons, elevated.changeCount], [3, false, ["Elevated"], 0]);
    assert.equal(await shells.recorder.changesAsync("s1", elevated.entryId), null);
    assert.deepEqual([plain.isUndoable, plain.reasons, plain.changeCount], [true, [], 1]);
  });

  it("adopts a kept command in its folder again, and one kept with no folder as its badge alone, sending each as recorded", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    const inFolder: TerminalCommandRecorded = new TerminalCommandRecorded("s1", 3, "e1", true, [], 1, false, "echo a");
    const bare: TerminalCommandRecorded = new TerminalCommandRecorded("s1", 9, "e2", false, [], 0, false, "ls");

    shells.recorder.adopt(inFolder, shells.folder);
    shells.recorder.adopt(bare, null);

    assert.deepEqual([shells.recorder.folderOf("e1"), shells.recorder.folderOf("e2")], [shells.folder, null]);
    assert.deepEqual(shells.recorded, [inFolder, bare]);
  });

  it("says that a kept command it adopts is forgotten when the journal has it no more, and that all are when undo is switched off", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    shells.recorder.adopt(new TerminalCommandRecorded("s1", 3, "e1", true, [], 1, false, "echo a"), shells.folder);
    await shells.moveToAsync("s1", shells.folder);
    const recorded: TerminalCommandRecorded = await shells.recordAsync("s1", 9, () => writeFile(shells.pathOf("a.txt"), "a2"));
    shells.isOn = false;
    shells.recorder.forgetWhenOff();
    const forgotten: readonly TerminalCommandRecorded[] = await vi.waitFor(() => {
      const found: readonly TerminalCommandRecorded[] = shells.recorded.filter(t => t.reasons.includes("Forgotten"));
      assert.equal(found.length, 2);
      return found;
    }, { timeout: 10_000 });

    assert.deepEqual(forgotten.map(t => [t.entryId, t.offset, t.isUndoable, t.changeCount, t.command]),
      [["e1", 3, false, 1, "echo a"], [recorded.entryId, 9, false, 1, recorded.command]]);
  });

  it("sends a home folder's command once, at its end, when its shell starts it twice, and with an empty line when the shell sent none", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    shells.recorder.moveTo("s1", shells.home);

    shells.recorder.begin(shells.start("s1", 3));
    shells.recorder.begin(shells.start("s1", 5));
    const beforeEnd: number = shells.recorded.length;
    shells.recorder.end("s1");
    shells.recorder.end("s1");
    shells.recorder.moveTo("s2", shells.home);
    shells.recorder.begin(new TerminalCommandStart("s2", 4, Date.now(), null));
    shells.recorder.end("s2");

    assert.deepEqual([beforeEnd, shells.recorded.map(t => [t.sessionId, t.offset, t.command])], [0, [["s1", 3, "a command"], ["s2", 4, ""]]]);
  });

  it("names a command its shell started with no line by the line the shell typed, before its end or by sending it again once after", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    shells.recorder.moveTo("s1", shells.home);
    shells.recorder.moveTo("s2", shells.home);

    shells.recorder.begin(shells.start("s1", 4, null));
    shells.recorder.name("s1", "echo hi");
    shells.recorder.end("s1");
    shells.recorder.begin(shells.start("s2", 6, null));
    shells.recorder.end("s2");
    shells.recorder.name("s2", "");
    shells.recorder.name("s3", "ls");
    shells.recorder.name("s2", "ls");
    shells.recorder.name("s2", "ls -a");

    assert.deepEqual(shells.recorded.map(t => [t.sessionId, t.offset, t.command]), [["s1", 4, "echo hi"], ["s2", 6, ""], ["s2", 6, "ls"]]);
    assert.equal(shells.recorded[1]?.entryId, shells.recorded[2]?.entryId);
  });

  it("names a recorded command its shell started with no line, and keeps the name when it sends the command again as undone", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a", "b.txt": "b" });
    await shells.moveToAsync("s1", shells.folder);

    const named: TerminalCommandRecorded = await shells.recordAsync("s1", 3, async () => {
      shells.recorder.name("s1", "make");
      await writeFile(shells.pathOf("a.txt"), "a2");
    }, null);
    const late: TerminalCommandRecorded = await shells.recordAsync("s1", 9, () => writeFile(shells.pathOf("b.txt"), "b2"), null);
    shells.recorder.name("s1", "touch b.txt");
    const undone: TerminalUndoResult = await shells.recorder.undoAsync("s1", late.entryId);

    assert.deepEqual([late.reasons, undone.refusal], [[], null]);
    assert.equal(named.command, "make");
    assert.deepEqual(shells.recorded.slice(1).map(t => [t.entryId === late.entryId, t.isUndone, t.command]),
      [[true, false, ""], [true, false, "touch b.txt"], [true, true, "touch b.txt"]]);
  });

  it("waits for its work before it closes the journal", async () => {
    const shells: Shells = await Shells.createAsync({ "a.txt": "a" });
    recorders.splice(0);

    shells.recorder.moveTo("s1", shells.folder);
    await shells.recorder.closeAsync();

    assert.deepEqual(shells.log.messages, []);
  });

  it("logs a failure to record instead of throwing it", async () => {
    const shells: Shells = await Shells.createAsync({});
    await writeFile(path.join(path.dirname(shells.folder), "store"), "not a folder");

    shells.recorder.moveTo("s1", shells.folder);
    await vi.waitFor(() => assert.equal(shells.log.messages.length, 1), { timeout: 10_000 });

    assert.match(shells.log.messages[0] ?? "", /could not be recorded/u);
  });
});
