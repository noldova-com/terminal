/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, it } from "vitest";

import type { IJournalEntry } from "../../src/undo/interfaces/i-journal-entry.ts";
import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import { UndoFolders } from "../../src/undo/services/undo-folders.ts";
import { UndoHistory } from "../../src/undo/services/undo-history.ts";
import { PrivateFolder } from "../fixtures/private-folder.fixture.ts";
import { removedFilesIn } from "../fixtures/removed-files.fixture.ts";

const roots: string[] = [];
const journals: SnapshotJournal[] = [];

async function rootAsync(): Promise<string> {
  const root: string = await realpath(await mkdtemp(path.join(tmpdir(), "terminal-safety-")));
  roots.push(root);
  return root;
}

function journalIn(root: string, folderBytes?: number, totalBytes?: number): SnapshotJournal {
  const journal: SnapshotJournal = new SnapshotJournal(path.join(root, "store"), process.platform, removedFilesIn(root), undefined, undefined, undefined, folderBytes, totalBytes);
  journals.push(journal);
  return journal;
}

async function recordAsync(journal: SnapshotJournal, folder: string, command: () => Promise<unknown>): Promise<IJournalEntry> {
  await journal.prepareAsync(folder);
  const id: string = await journal.beginAsync("terminal", folder, "a command", Date.now() - 60_000);
  await command();
  return journal.endAsync(id);
}

async function bytesAsync(folder: string): Promise<number> {
  let bytes: number = 0;
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true }))
    if (entry.isFile())
      bytes += (await stat(path.join(entry.parentPath, entry.name))).size;
  return bytes;
}

afterEach(async () => {
  for (const journal of journals.splice(0))
    await journal.closeAsync();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe("Undo's safety", () => {
  it("moves files a command made to the trash in one folder, and brings back the ones it changed and deleted", async () => {
    const root: string = await rootAsync();
    const work: string = path.join(root, "work");
    await mkdir(work);
    await writeFile(path.join(work, "a.txt"), "a", { mode: 0o640 });
    await writeFile(path.join(work, "b.txt"), "b");
    const journal: SnapshotJournal = journalIn(root);
    const entry: IJournalEntry = await recordAsync(journal, work, async () => {
      await writeFile(path.join(work, "a.txt"), "changed");
      await rm(path.join(work, "b.txt"));
      await mkdir(path.join(work, "new"));
      await writeFile(path.join(work, "new", "c.txt"), "c");
    });

    const result = await journal.undoAsync(entry.id, entry.endedAt);

    assert.equal(result.undone, true);
    assert.deepEqual([await readFile(path.join(work, "a.txt"), "utf8"), await readFile(path.join(work, "b.txt"), "utf8")], ["a", "b"]);
    assert.equal((await stat(path.join(work, "a.txt"))).mode & 0o777, process.platform === "win32" ? 0o666 : 0o640);
    assert.deepEqual((await readdir(work, { recursive: true })).sort(), ["a.txt", "b.txt", "new"]);
    const trashed: readonly string[] = await readdir(path.join(root, "trash"));
    assert.equal(trashed.length, 1);
    assert.equal(await readFile(path.join(root, "trash", trashed[0] ?? "", "new", "c.txt"), "utf8"), "c");
  });

  it("writes nothing through a folder that became a link to another place", async () => {
    const root: string = await rootAsync();
    const work: string = path.join(root, "work");
    const outside: string = path.join(root, "outside");
    await mkdir(path.join(work, "sub"), { recursive: true });
    await mkdir(outside);
    await writeFile(path.join(work, "sub", "a.txt"), "a");
    const journal: SnapshotJournal = journalIn(root);
    const entry: IJournalEntry = await recordAsync(journal, work, () => rm(path.join(work, "sub"), { recursive: true }));
    await symlink(outside, path.join(work, "sub"), "junction");

    const result = await journal.undoAsync(entry.id, entry.endedAt);

    assert.equal(result.undone, false);
    assert.deepEqual(await readdir(outside), []);
  });

  it("keeps its copies private, and removes them when it closes or is cleared", async () => {
    const root: string = await rootAsync();
    PrivateFolder.passOnRead(root);
    const work: string = path.join(root, "work");
    await mkdir(work);
    await writeFile(path.join(work, "a.txt"), "a");
    const journal: SnapshotJournal = new SnapshotJournal(path.join(root, "store"), process.platform, removedFilesIn(root), undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, t => PrivateFolder.makeAsync(t));
    journals.push(journal);
    await recordAsync(journal, work, () => writeFile(path.join(work, "a.txt"), "a2"));
    const kept: readonly string[] = await readdir(path.join(root, "store"), { recursive: true });
    assert.ok(kept.length >= 2);
    PrivateFolder.assertPrivate(...kept.map(t => path.join(root, "store", t)));

    await journal.clearAsync();

    const left = await readdir(path.join(root, "store"), { recursive: true, withFileTypes: true });
    assert.deepEqual(left.filter(t => t.isFile()).map(t => t.name), [".ignore"]);
    assert.equal((await journal.listAsync()).length, 0);
  });

  it("keeps no copies when their folder can't be made private, neither while a command runs nor after it", async () => {
    const root: string = await rootAsync();
    const work: string = path.join(root, "work");
    await mkdir(work);
    await writeFile(path.join(work, "a.txt"), "a");
    const refuse: () => Promise<void> = () => Promise.reject(new Error("no such right"));
    const working: SnapshotJournal = new SnapshotJournal(path.join(root, "store"), process.platform, removedFilesIn(root), undefined, undefined, undefined, undefined,
      undefined, new UndoHistory(path.join(root, "history")), undefined, undefined, refuse);
    const after: SnapshotJournal = new SnapshotJournal(path.join(root, "store-2"), process.platform, removedFilesIn(root), undefined, undefined, undefined, undefined,
      undefined, new UndoHistory(path.join(root, "history-2"), undefined, undefined, refuse));
    journals.push(working, after);

    await assert.rejects(working.prepareAsync(work), { message: "no such right" });
    const entry: IJournalEntry = await recordAsync(after, work, () => writeFile(path.join(work, "a.txt"), "a2"));

    assert.notEqual(entry.state, "Undoable");
    assert.deepEqual((await readdir(root)).filter(t => t === "store" || t.startsWith("history")), []);
  });

  it("keeps all its copies of the folders under the total limit, and nothing of a folder no shell is in", async () => {
    const root: string = await rootAsync();
    const journal: SnapshotJournal = journalIn(root, 1_000, 4_000);
    for (const name of ["one", "two", "three", "four", "five", "six"]) {
      const work: string = path.join(root, name);
      await mkdir(work);
      await writeFile(path.join(work, "a.txt"), "a".repeat(400));
      const entry: IJournalEntry = await recordAsync(journal, work, () => writeFile(path.join(work, "a.txt"), "b".repeat(400)));
      assert.equal(entry.state, "Undoable");
      await journal.leaveAsync(work);
      assert.equal(await bytesAsync(path.join(root, "store")), 0);
    }
    assert.equal((await journal.listAsync()).length, 6);
  });

  it("keeps nothing in a folder that a .gitignore above it leaves out", async () => {
    const root: string = await rootAsync();
    const repository: string = path.join(root, "repository");
    const ignored: string = path.join(repository, "out", "deep");
    await mkdir(path.join(repository, ".git"), { recursive: true });
    await mkdir(ignored, { recursive: true });
    await mkdir(path.join(repository, "source", "deep"), { recursive: true });
    await writeFile(path.join(repository, ".gitignore"), "out/\n");
    await writeFile(path.join(ignored, "a.txt"), "a");
    const journal: SnapshotJournal = journalIn(root);

    const entry: IJournalEntry = await recordAsync(journal, ignored, () => writeFile(path.join(ignored, "a.txt"), "a2"));
    const other: IJournalEntry = await recordAsync(journal, path.join(repository, "source", "deep"),
      () => writeFile(path.join(repository, "source", "deep", "b.txt"), "b"));

    assert.deepEqual([entry.reasons, other.reasons], [["FolderNotRecorded"], []]);
  });

  it.runIf(process.platform === "darwin")("stays out of the home folder, its private and media folders, system folders and folders a link leads there", async () => {
    const root: string = await rootAsync();
    const home: string = path.join(root, "home");
    for (const name of ["Library/Things", ".ssh", "Documents/work", "code/app/node_modules/x"])
      await mkdir(path.join(home, name), { recursive: true });
    await symlink(path.join(home, "Library"), path.join(root, "link"));
    const folders: UndoFolders = new UndoFolders(home, "darwin", {});
    const kept: readonly string[] = [path.join(home, "code"), path.join(home, "code", "app"), path.join(home, "Documents", "work")];
    const left: readonly string[] = ["/", "/Users", "/etc", "/usr/local", "/tmp", "/Applications", "/Volumes/other", root, home, path.join(home, "Library", "Things"),
      path.join(home, "library"), path.join(home, ".ssh"), path.join(home, "Documents"), path.join(home, "Pictures", "a"), path.join(root, "link", "Things"),
      path.join(home, "code", "app", "node_modules", "x")];

    assert.deepEqual(kept.filter(t => !folders.keeps(t)), []);
    assert.deepEqual(left.filter(t => folders.keeps(t)), []);
  });

  it.runIf(process.platform !== "win32" && process.getuid?.() !== 0)("stays out of a folder whose disk it can't tell", async () => {
    const root: string = await rootAsync();
    const [home, closed]: readonly string[] = [path.join(root, "home"), path.join(root, "closed")];
    for (const folder of [home!, path.join(closed!, "work")])
      await mkdir(folder, { recursive: true });
    const folders: UndoFolders = new UndoFolders(home!, process.platform, {});
    const keeps = (): boolean => folders.keeps(path.join(closed!, "work"));

    const open: boolean = keeps();
    await chmod(closed!, 0);
    const shut: boolean = keeps();
    await chmod(closed!, 0o700);

    assert.deepEqual([open, shut], [true, false]);
  });

  it.runIf(process.platform === "linux")("stays out of Linux's own folders, other people's homes and the home's private and media folders, and follows a home inside a system folder", async () => {
    const root: string = await rootAsync();
    const home: string = path.join(root, "home");
    for (const name of [".ssh", "Documents/work", "code"])
      await mkdir(path.join(home, name), { recursive: true });
    await symlink("/etc", path.join(home, "code", "link"));
    const folders: UndoFolders = new UndoFolders(home, "linux", {});
    const kept: readonly string[] = [path.join(home, "code"), path.join(home, "Documents", "work"), path.join(root, "beside"), "/srv/site", "/work"];
    const left: readonly string[] = ["/", "/bin", "/boot/grub", "/dev/shm", "/etc", "/etc/ssh", "/home", "/home/someone-else/code", "/lib/x", "/opt/tool", "/proc/self", "/root", "/run/user", "/sbin", "/sys/kernel",
      "/tmp", "/usr/local/bin", "/var/log", tmpdir(), root, home, path.join(home, ".ssh"), path.join(home, "Documents"), path.join(home, "Videos", "a"), path.join(home, "snap", "a"), path.join(home, "code", "link", "ssh")];

    assert.deepEqual(kept.filter(t => !folders.keeps(t)), []);
    assert.deepEqual(left.filter(t => folders.keeps(t)), []);
    assert.equal(new UndoFolders("/var/home/anna", "linux", {}).keeps("/var/home/anna/code"), true);
    assert.equal(new UndoFolders("/opt/noldova-test-home", "linux", {}).keeps("/opt/noldova-test-home/code"), true);
  });

  it.runIf(process.platform === "win32")("stays out of the folders Windows names as its own, other people's homes and each drive's own folders, in any case, and follows the temporary folder's folders", async () => {
    const root: string = await rootAsync();
    const drive: string = path.parse(root).root;
    const system: string = process.env["SystemRoot"]!;
    const people: string = path.dirname(process.env["PUBLIC"]!);
    const home: string = path.join(people, "another-person");
    const folders: UndoFolders = new UndoFolders(home, "win32", { ...Object.fromEntries(Object.entries(process.env).filter(([t]) => t.toUpperCase() !== "PROGRAMDATA")), ProgramData: path.join(drive, "noldova-moved-data") });
    const kept: readonly string[] = [path.join(home, "code"), path.join(home, "Documents", "work"), path.join(drive, "work"), path.join(drive, "work", "deep"), root, path.join(root, "a")];
    const left: readonly string[] = [drive, system, system.toUpperCase(), path.join(system, "System32"), process.env["ProgramFiles"]!, path.join(process.env["ProgramFiles"]!, "a"), path.join(process.env["LOCALAPPDATA"]!, "a"),
      path.join(process.env["APPDATA"]!, "a"), path.join(drive, "noldova-moved-data", "a"), people, path.join(people, "someone-else", "code"), path.join(drive, "$Recycle.Bin", "a"), path.join(drive, "System Volume Information"),
      tmpdir(), home, path.join(home, "AppData", "LocalLow", "a"), path.join(home, "Documents"), path.join(home, "Videos", "a"), path.join(home, ".ssh")];

    assert.deepEqual(kept.filter(t => !folders.keeps(t)), []);
    assert.deepEqual(left.filter(t => folders.keeps(t)), []);
  });
});
