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
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, it } from "vitest";

import { EntryState } from "../../src/undo/enums/entry-state.ts";
import { NotUndoableReason } from "../../src/undo/enums/not-undoable-reason.ts";
import type { IJournalEntry } from "../../src/undo/interfaces/i-journal-entry.ts";
import { FileCloner } from "../../src/undo/services/file-cloner.ts";
import { GitProgram } from "../../src/undo/services/git-program.ts";
import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";

const git: string | null = await GitProgram.findAsync(process.platform, process.env);
const isWindows: boolean = process.platform === "win32";
/** The store of these tests holds 1,000 bytes, and smaller files fill it, so there's no room for this one. */
const long: string = `${"a long line\n".repeat(10)}end\n`;

class Repository {
  private static readonly all: Repository[] = [];
  public readonly root: string;
  public readonly folder: string;
  public readonly journal: SnapshotJournal;

  /** With a disk that can't clone, so that only Git is left. */
  private constructor(root: string) {
    this.root = root;
    this.folder = path.join(root, "work");
    this.journal = new SnapshotJournal(path.join(root, "store"), process.platform, removedFilesIn(root), undefined, undefined, undefined, 1_000,
      undefined, undefined, undefined, new FileCloner("win32"));
    Repository.all.push(this);
  }

  public static async createAsync(): Promise<Repository> {
    const made: Repository = new Repository(await mkdtemp(path.join(tmpdir(), "terminal-held-")));
    await mkdir(made.folder);
    await Repository.fillAsync(made.folder);
    await writeFile(path.join(made.root, "no-settings"), "");
    await made.gitAsync("init", "-q");
    return made;
  }

  public static async fillAsync(folder: string): Promise<void> {
    for (let index = 0; index < 10; index++)
      await writeFile(path.join(folder, `filler-${index}`), "f".repeat(100));
  }

  public static async endAsync(): Promise<void> {
    for (const { journal, root } of Repository.all.splice(0)) {
      await journal.closeAsync();
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }

  public async gitInAsync(folder: string, ...args: readonly string[]): Promise<void> {
    await promisify(execFile)(git!, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "gc.auto=0", ...args], { cwd: folder, env: {
      ...process.env, HOME: this.root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(this.root, "no-settings")
    } });
  }

  public gitAsync(...args: readonly string[]): Promise<void> {
    return this.gitInAsync(this.folder, ...args);
  }

  public pathOf(name: string): string {
    return path.join(this.folder, name);
  }

  public async commitAsync(name: string, content: string): Promise<void> {
    await writeFile(this.pathOf(name), content);
    await this.gitAsync("add", name);
    await this.gitAsync("commit", "-qm", name);
  }

  /** What happens after undo looked for the files in Git and before the command. */
  public async betweenAsync(work: () => Promise<void>): Promise<void> {
    await this.journal.lookedAsync(this.folder);
    await work();
    await this.journal.catchUpAsync(this.folder);
  }

  public async recordAsync(command: () => Promise<void>, folder: string = this.folder): Promise<IJournalEntry> {
    await this.journal.lookedAsync(folder);
    const token: string = await this.journal.beginAsync("terminal", folder, "a command", Date.now());
    await command();
    return this.journal.endAsync(token);
  }

  public async undoneAsync(entry: IJournalEntry, name: string): Promise<string> {
    assert.equal(entry.state, EntryState.Undoable, entry.reasons.join());
    const result = await this.journal.undoAsync(entry.id, entry.endedAt ?? "");
    assert.equal(result.undone, true);
    return readFile(this.pathOf(name), "utf8");
  }
}

describe.skipIf(Object.isNull(git))("HeldFiles", { timeout: 30_000 }, () => {
  afterEach(() => Repository.endAsync());

  it("brings a changed file back that only Git had room for", async () => {
    const repository: Repository = await Repository.createAsync();
    await repository.commitAsync("a.txt", long);

    const entry: IJournalEntry = await repository.recordAsync(() => writeFile(repository.pathOf("a.txt"), "short\n"));

    assert.equal(await repository.undoneAsync(entry, "a.txt"), long);
  });

  it("brings a file back that is only staged", async () => {
    const repository: Repository = await Repository.createAsync();
    await writeFile(repository.pathOf("a.txt"), long);
    await repository.gitAsync("add", "a.txt");

    const entry: IJournalEntry = await repository.recordAsync(() => rm(repository.pathOf("a.txt")));

    assert.equal(await repository.undoneAsync(entry, "a.txt"), long);
  });

  it.skipIf(isWindows)("brings a file back after the repository was deleted", async () => {
    const repository: Repository = await Repository.createAsync();
    await repository.commitAsync("a.txt", long);
    await repository.gitAsync("gc", "-q");
    await repository.commitAsync("b.txt", `${long}b`);
    await repository.betweenAsync(() => rm(repository.pathOf(".git"), { recursive: true }));

    const entry: IJournalEntry = await repository.recordAsync(async () => {
      await rm(repository.pathOf("a.txt"));
      await rm(repository.pathOf("b.txt"));
    });

    assert.equal(await repository.undoneAsync(entry, "a.txt"), long);
    assert.equal(await readFile(repository.pathOf("b.txt"), "utf8"), `${long}b`);
  });

  it.skipIf(isWindows)("brings a file back that an amend and a cleanup took out of Git", async () => {
    const repository: Repository = await Repository.createAsync();
    await repository.commitAsync("a.txt", long);
    await repository.betweenAsync(async () => {
      await repository.gitAsync("rm", "-q", "--cached", "a.txt");
      await repository.gitAsync("commit", "-qm", "again", "--amend", "--allow-empty");
      await repository.gitAsync("reflog", "expire", "--expire=now", "--all");
      await repository.gitAsync("gc", "-q", "--prune=now");
    });

    const entry: IJournalEntry = await repository.recordAsync(() => writeFile(repository.pathOf("a.txt"), "short\n"));

    assert.equal(await repository.undoneAsync(entry, "a.txt"), long);
  });

  it("promises nothing when Git's copy was gone before the command", async () => {
    const repository: Repository = await Repository.createAsync();
    await repository.commitAsync("a.txt", long);
    await repository.betweenAsync(async () => {
      await rm(path.join(repository.root, "store"), { recursive: true });
      await rm(repository.pathOf(".git"), { recursive: true });
    });

    const entry: IJournalEntry = await repository.recordAsync(() => writeFile(repository.pathOf("a.txt"), "short\n"));

    assert.equal(entry.state, EntryState.NotUndoable);
  });

  it("promises nothing for a file whose line ends differ in Git", async () => {
    const repository: Repository = await Repository.createAsync();
    await repository.gitAsync("config", "core.autocrlf", "true");
    await repository.commitAsync("a.txt", long.replaceAll("\n", "\r\n"));

    const entry: IJournalEntry = await repository.recordAsync(() => writeFile(repository.pathOf("a.txt"), "short\n"));

    assert.equal(entry.state, EntryState.NotUndoable);
    assert.deepEqual(entry.reasons, [NotUndoableReason.FileTooLarge]);
  });

  it("promises nothing for a file that was changed after the last commit", async () => {
    const repository: Repository = await Repository.createAsync();
    await repository.commitAsync("a.txt", long);
    await writeFile(repository.pathOf("a.txt"), `${long}more`);

    const entry: IJournalEntry = await repository.recordAsync(() => writeFile(repository.pathOf("a.txt"), "short\n"));

    assert.equal(entry.state, EntryState.NotUndoable);
  });

  it("finds the contents of a worktree and of a clone that shares its objects", async () => {
    const repository: Repository = await Repository.createAsync();
    await repository.commitAsync("a.txt", long);
    const others: readonly string[] = [path.join(repository.root, "tree"), path.join(repository.root, "clone")];
    await repository.gitAsync("worktree", "add", "-q", others[0]!);
    await repository.gitAsync("clone", "-qs", repository.folder, others[1]!);

    for (const other of others) {
      await Repository.fillAsync(other);
      const entry: IJournalEntry = await repository.recordAsync(() => writeFile(path.join(other, "a.txt"), "short\n"), other);
      assert.equal(entry.state, EntryState.Undoable, `${other}: ${entry.reasons.join()}`);
      const { undone, refusal, paths } = await repository.journal.undoAsync(entry.id, entry.endedAt ?? "");
      assert.equal(undone, true, `${refusal}: ${paths.join()}`);
      assert.equal(await readFile(path.join(other, "a.txt"), "utf8"), long);
    }
  });

  it("starts nothing that is set in the repository", async () => {
    const repository: Repository = await Repository.createAsync();
    await repository.commitAsync("a.txt", long);
    const trace: string = path.join(repository.root, "ran");
    await repository.gitAsync("config", "core.fsmonitor", `touch '${trace}'`);
    await repository.gitAsync("config", "core.pager", `touch '${trace}'`);

    const entry: IJournalEntry = await repository.recordAsync(() => writeFile(repository.pathOf("a.txt"), "short\n"));

    assert.equal(await repository.undoneAsync(entry, "a.txt"), long);
    await assert.rejects(stat(trace));
  });
});
