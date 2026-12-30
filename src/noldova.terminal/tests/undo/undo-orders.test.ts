/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import type { PathLike, StatOptions } from "node:fs";
import { cp, link, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, vi } from "vitest";

import { EntryState } from "../../src/undo/enums/entry-state.ts";
import type { IJournalEntry } from "../../src/undo/interfaces/i-journal-entry.ts";
import type { IUndoResult } from "../../src/undo/interfaces/i-undo-result.ts";
import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import { UndoHistory } from "../../src/undo/services/undo-history.ts";
import type { FileSteps } from "../fixtures/file-steps.fixture.ts";
import { removedFilesIn } from "../fixtures/removed-files.fixture.ts";

const steps: FileSteps = await vi.hoisted(async (): Promise<FileSteps> => new (await import("../fixtures/file-steps.fixture.ts")).FileSteps());

vi.mock("node:fs/promises", async importOriginal => {
  const actual: typeof import("node:fs/promises") = await importOriginal<typeof import("node:fs/promises")>();
  const step = (operation: string, file: PathLike): Promise<void> | undefined => steps.before?.(operation, String(file), "");
  return {
    ...actual,
    lstat: async (file: PathLike, options?: StatOptions) => (await step("lstat", file), await actual.lstat(file, options)),
    open: async (file: PathLike, flags: string, mode?: number) => (await step("open", file), await actual.open(file, flags, mode)),
    mkdir: async (file: PathLike, options?: { recursive?: boolean }) => (await step("mkdir", file), await actual.mkdir(file, options)),
    link: async (from: PathLike, to: PathLike) => (await step("link", to), await actual.link(from, to)),
    rename: async (from: PathLike, to: PathLike) => (await step("rename", to), await actual.rename(from, to)),
    readFile: async (file: PathLike, options: "utf8") => (await step("readFile", file), await actual.readFile(file, options)),
    readdir: async (file: PathLike, options: { withFileTypes: true }) => (await step("readdir", file), await actual.readdir(file, options)),
    rm: async (file: PathLike, options: { recursive?: boolean; force?: boolean }) => (await step("rm", file), await actual.rm(file, options)),
    stat: async (file: PathLike, options?: StatOptions) => (await step("stat", file), await actual.stat(file, options))
  };
});

/** When something happens, from before an undo to after it. The first change of a file is that at which "MovingFirst" is reached. */
const moments = ["Before", "NotingStart", "Preparing", "MovingFirst", "MovingLast", "NotingEnd", "After"] as const;
type Moment = typeof moments[number];
/** Where an undo may still stop. */
const early: ReadonlySet<Moment> = new Set<Moment>(["Before", "NotingStart", "Preparing"]);

const period: string = "period";
const before: Readonly<Record<string, string>> = { "a.txt": "a", "gone.txt": "gone" };
const after: Readonly<Record<string, string>> = { "a.txt": "a2", "made.txt": "made" };
const failure = (code: string): Error => Object.assign(new Error(`${code}: made up`), { code });

class Orders {
  private static readonly all: Orders[] = [];
  public readonly root: string;
  public readonly work: string;
  public readonly history: string;
  public days: number = 14;
  /** What fails or hangs from now on, besides the moment. */
  public trouble: ((operation: string, file: string) => Promise<void>) | null = null;
  private readonly journals: SnapshotJournal[] = [];
  private readonly ending: PromiseWithResolvers<void> = Promise.withResolvers<void>();

  private constructor(root: string) {
    this.root = root;
    this.work = path.join(root, "work");
    this.history = path.join(root, "history");
    this.ending.promise.catch(() => undefined);
    Orders.all.push(this);
  }

  public static async createAsync(): Promise<Orders> {
    const orders: Orders = new Orders(await mkdtemp(path.join(tmpdir(), "terminal-orders-")));
    await mkdir(orders.work);
    for (const [name, content] of Object.entries(before))
      await writeFile(path.join(orders.work, name), content);
    return orders;
  }

  public static async endAsync(): Promise<void> {
    steps.reset();
    for (const { journals, root, ending } of Orders.all.splice(0)) {
      ending.reject(failure("EIO"));
      for (const journal of journals)
        await journal.closeAsync();
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }

  /** Where a crashed app stands still, until the test is over. */
  public crashAsync(): Promise<void> {
    return this.ending.promise;
  }

  /** A start of the app. */
  public async startAsync(): Promise<SnapshotJournal> {
    const journal: SnapshotJournal = this.newJournal();
    await journal.openAsync();
    return journal;
  }

  public newJournal(): SnapshotJournal {
    const journal: SnapshotJournal = new SnapshotJournal(path.join(this.root, `store-${this.journals.length}`), process.platform, removedFilesIn(this.root), undefined,
      undefined, undefined, undefined, undefined, new UndoHistory(this.history, () => null, () => this.days, undefined, path.join(this.root, "earlier")));
    this.journals.push(journal);
    return journal;
  }

  /** A command that changes a file, removes one and makes one. */
  public async recordAsync(journal: SnapshotJournal): Promise<IJournalEntry> {
    await journal.prepareAsync(this.work);
    const id: string = await journal.beginAsync("terminal", this.work, "make", Date.now());
    await rm(path.join(this.work, "gone.txt"));
    for (const [name, content] of Object.entries(after))
      await writeFile(path.join(this.work, name), content);
    const entry: IJournalEntry = await journal.endAsync(id);
    assert.equal(entry.state, EntryState.Undoable, entry.reasons.join());
    return entry;
  }

  /** Undoes the command, and does `event` at the moment. When it's a crash, the undo never goes on, and the answer is null. */
  public async undoAsync(journal: SnapshotJournal, entry: IJournalEntry, moment: Moment, event: () => Promise<unknown>, isCrash: boolean = false): Promise<IUndoResult | null> {
    const reached: PromiseWithResolvers<null> = Promise.withResolvers<null>();
    let done: Promise<unknown> | null = null;
    let notes: number = 0;
    let moves: number = 0;
    const isNow = (operation: string, file: string): boolean => {
      const name: string = path.basename(file);
      const isNote: boolean = operation === "rename" && name === `${entry.id}.json`;
      const isMove: boolean = operation === "rename" && (name.startsWith("kept-by-undo-") || file.includes("Files removed by undo"));
      notes += isNote ? 1 : 0;
      moves += isMove ? 1 : 0;
      switch (moment) {
        case "NotingStart":
          return isNote && notes === 1;
        case "Preparing":
          return operation === "link" && name.includes("-now-");
        case "MovingFirst":
          return isMove && moves === 1;
        case "MovingLast":
          return isMove && file.includes("Files removed by undo");
        case "NotingEnd":
          return isNote && notes === 2;
        default:
          return false;
      }
    };
    steps.before = async (operation, file) => {
      if (Object.isNull(done) && isNow(operation, file)) {
        done = event();
        if (isCrash) {
          await done;
          reached.resolve(null);
          await this.crashAsync();
        }
      }
      await this.trouble?.(operation, file);
    };
    if (moment === "Before")
      done = event();
    if (moment === "Before" && isCrash)
      return await done!.then(() => null);
    const answer: Promise<IUndoResult> = journal.undoAsync(entry.id, entry.endedAt);
    const result: IUndoResult | null = await Promise.race([answer, reached.promise]);
    if (moment === "After")
      done = event();
    assert.ok(!Object.isNull(done), `The undo never came to ${moment}.`);
    await done;
    return result;
  }

  public async filesAsync(): Promise<Readonly<Record<string, string>>> {
    const files: Record<string, string> = {};
    for (const name of (await readdir(this.work)).sort())
      files[name] = await readFile(path.join(this.work, name), "utf8");
    return files;
  }

  public async keptAsync(): Promise<readonly string[]> {
    return (await readdir(this.history)).filter(t => t !== period);
  }

  /** Nothing of the command is listed, shown or undone. */
  public async requireGoneAsync(journal: SnapshotJournal, entry: IJournalEntry): Promise<void> {
    const files: Readonly<Record<string, string>> = await this.filesAsync();
    assert.deepEqual([(await journal.listAsync()).length, await journal.contentsAsync(entry.id, path.join(this.work, "a.txt"), 100), journal.omissionsOf(entry.id),
      (await journal.undoAsync(entry.id, entry.endedAt)).refusal], [0, null, null, "Unknown"]);
    assert.deepEqual(await this.filesAsync(), files);
  }

  /** The command is there, and its undo gives the files of before it. */
  public async requireUndoneAsync(journal: SnapshotJournal, entry: IJournalEntry): Promise<void> {
    const [listed]: readonly IJournalEntry[] = await journal.listAsync();
    assert.equal(listed?.id, entry.id);
    if (listed.state !== EntryState.Undone)
      assert.deepEqual([(await journal.undoAsync(entry.id, entry.endedAt)).undone], [true]);
    assert.deepEqual(await this.filesAsync(), before);
  }
}

const day: number = 24 * 60 * 60 * 1_000;

/** Makes the kept command this many days older, and changes what else is given. */
async function ageAsync(orders: Orders, id: string, days: number, change: object = {}): Promise<void> {
  const file: string = path.join(orders.history, `${id}.json`);
  const kept = JSON.parse(await readFile(file, "utf8")) as { startedAt: string; endedAt: string };
  const earlier = (time: string): string => new Date(Date.parse(time) - days * day).toISOString();
  await writeFile(file, JSON.stringify({ ...kept, startedAt: earlier(kept.startedAt), endedAt: earlier(kept.endedAt), ...change }));
}

/** From here on the clock is ahead by this much. */
function moveClock(days: number): void {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + days * day });
}

/** Each file is as the command left it or as before it, and nothing else is there. After a crash some can be the one and some the other. */
async function requireWholeAsync(orders: Orders): Promise<void> {
  const files: Readonly<Record<string, string>> = await orders.filesAsync();
  for (const name of new Set<string>([...Object.keys(files), ...Object.keys(before), ...Object.keys(after)]))
    assert.ok([before[name], after[name]].includes(files[name]), `${name}: ${files[name]}`);
}

afterEach(async () => {
  vi.useRealTimers();
  await Orders.endAsync();
});

describe("An undo when undo is switched off", () => {
  it.each(moments)("stops before its first change and ends after it, and nothing of the command comes back: %s", async moment => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    let clearing: Promise<void> = Promise.resolve();

    const result: IUndoResult | null = await orders.undoAsync(journal, entry, moment, async () => {
      clearing = journal.clearAsync();
    });
    await clearing;

    assert.deepEqual([result?.undone, result?.refusal, await orders.filesAsync()], early.has(moment) ? [false, "Unknown", after] : [true, null, before]);
    await orders.requireGoneAsync(journal, entry);
    assert.deepEqual(await orders.keptAsync(), []);
    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });

  it.each(moments)("lets the command go for good on a full disk and when nothing can be removed or read: %s", async moment => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    let clearing: Promise<unknown> = Promise.resolve();

    const result: IUndoResult | null = await orders.undoAsync(journal, entry, moment, async () => {
      orders.trouble = async (operation, file) => {
        if (operation === "rename" && path.basename(file) === period)
          throw failure("ENOSPC");
        if (path.dirname(file) === orders.history && operation === "rm" && path.basename(file).startsWith(entry.id) || file === orders.history)
          throw failure("EIO");
      };
      clearing = journal.clearAsync().catch(() => undefined);
    });
    await clearing;
    const kept: readonly string[] = await readdir(path.join(orders.root, "history")).catch(() => []);
    await orders.requireGoneAsync(journal, entry);
    steps.before = null;

    assert.deepEqual([result?.undone, kept.length], [!early.has(moment), 0]);
    assert.deepEqual([(await orders.keptAsync()).includes(`${entry.id}.json`), (await readdir(orders.history)).includes(period)], [true, false]);
    await orders.requireGoneAsync(await orders.startAsync(), entry);
    assert.deepEqual(await orders.keptAsync(), []);
  });

  it.each(moments.flatMap(t => [["its period is written", t], ["it has removed anything", t]] as const))("counts after a crash before %s: %s", async (at, moment) => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    const old: string = await readFile(path.join(orders.history, period), "utf8");
    const crashed: PromiseWithResolvers<void> = Promise.withResolvers<void>();

    await orders.undoAsync(journal, entry, moment, () => {
      orders.trouble = async (operation, file) => {
        if (at === "its period is written" ? operation === "rename" && path.basename(file) === period : operation === "rm" && file.startsWith(orders.history)) {
          crashed.resolve();
          await orders.crashAsync();
        }
      };
      void journal.clearAsync().catch(() => undefined);
      // While an undo runs, nothing is removed, so there the crash comes once the period is written.
      return at === "its period is written" || moment === "Before" || moment === "After" ? crashed.promise
        : vi.waitFor(async () => assert.notEqual(await readFile(path.join(orders.history, period), "utf8"), old), { timeout: 5_000 });
    }, moment !== "After");
    steps.before = null;
    const next: SnapshotJournal = await orders.startAsync();
    // The setting was saved before, so the start with undo off begins a new period too.
    if (at === "its period is written")
      await next.clearAsync();

    await requireWholeAsync(orders);
    await orders.requireGoneAsync(next, entry);
    assert.deepEqual(await orders.keptAsync(), []);
    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });
});

describe("Undo switched off", () => {
  it("tells one that waits nothing of where the files of before are", async () => {
    const orders: Orders = await Orders.createAsync();
    let journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    await journal.closeAsync();
    const file: string = path.join(orders.history, `${entry.id}.json`);
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")) as object, isUndoing: true }));
    const group: string = removedFilesIn(orders.root).groupOf(entry.id);
    await mkdir(group, { recursive: true });
    await writeFile(path.join(group, "made.txt"), "made");
    await writeFile(path.join(orders.work, `kept-by-undo-${entry.id.slice(0, 8)}-0-a.txt`), "by the person");
    steps.before = async (operation, t) => {
      if (operation === "rename" && t.endsWith("made.txt"))
        throw failure("EIO");
    };
    journal = await orders.startAsync();
    const shown: IUndoResult = await journal.undoAsync(entry.id, entry.endedAt);

    const clearing: Promise<void> = journal.clearAsync();
    const waiting: IUndoResult = await journal.undoAsync(entry.id, entry.endedAt);
    await clearing;

    assert.ok(shown.keptPaths.length > 0, JSON.stringify(shown));
    assert.deepEqual([waiting.undone, waiting.refusal, waiting.paths, waiting.keptPaths, waiting.unfinishedPaths], [false, "Unknown", [], [], []]);
  });

  it.each(["gone.txt", "made.txt"])("stops an undo that is about to change its first file, whatever comes before that: %s", async name => {
    const orders: Orders = await Orders.createAsync();
    const first: SnapshotJournal = await orders.startAsync();
    await first.prepareAsync(orders.work);
    const id: string = await first.beginAsync("terminal", orders.work, "make", Date.now());
    if (name === "gone.txt")
      await rm(path.join(orders.work, name));
    else
      await writeFile(path.join(orders.work, name), "made");
    const entry: IJournalEntry = await first.endAsync(id);
    // After a restart, no watcher of the folder looks at the undo's own files.
    await first.closeAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const files: Readonly<Record<string, string>> = await orders.filesAsync();
    const isChange = (operation: string, file: string): boolean => operation === "link" && file === path.join(orders.work, "gone.txt")
      || operation === "rename" && path.basename(file).startsWith("kept-by-undo-");
    // The last thing it waits for is a look at the file it wrote, or at the name the person's file gets. The files it tries out before are removed by then.
    const isTriedOut = (operation: string, file: string): boolean => operation === "rm" && (path.basename(file).includes("-now-") || file.includes("Files removed by undo"));
    let clearing: Promise<void> | null = null;
    let isPrepared: boolean = false;
    const operations: string[] = [];
    steps.before = async (operation, file) => {
      if (!Object.isNull(clearing))
        operations.push(isChange(operation, file) ? "change" : operation);
      else if (isPrepared && operation === "lstat" && file.includes(entry.id.slice(0, 8)))
        clearing = journal.clearAsync();
      isPrepared ||= isTriedOut(operation, file);
    };

    const result: IUndoResult = await journal.undoAsync(entry.id, entry.endedAt);
    await clearing;

    assert.deepEqual([Object.isNull(clearing), operations.includes("change"), result.undone, result.refusal, await orders.filesAsync()], [false, false, false, "Unknown", files]);
  });

  it.each([1, 2])("fails only when the disk also doesn't take the removal of its period: %i", async failures => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    let left: number = process.platform === "win32" ? 0 : failures;
    steps.before = async (operation, file) => {
      if (operation === "open" && file === orders.history && left-- > 0)
        throw failure("EIO");
    };

    const isFailed: boolean = await journal.clearAsync().then(() => false, () => true);
    steps.before = null;

    assert.equal(isFailed, failures === 2 && process.platform !== "win32");
    await orders.requireGoneAsync(journal, entry);
    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });
});

describe("An undo when its command gets too old", () => {
  it.each(moments)("stops before its first change and ends after it, and more days bring nothing back: %s", async moment => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);

    const result: IUndoResult | null = await orders.undoAsync(journal, entry, moment, async () => {
      orders.days = -1;
    });

    assert.deepEqual([result?.undone, result?.refusal, await orders.filesAsync()], early.has(moment) ? [false, "Unknown", after] : [true, null, before]);
    await orders.requireGoneAsync(journal, entry);
    await journal.limitAsync();
    orders.days = 1_000;
    await orders.requireGoneAsync(journal, entry);
    await orders.requireGoneAsync(await orders.startAsync(), entry);
    assert.deepEqual(await orders.keptAsync(), []);
  });

  /** Its removal fails: "kept" is a command whose entry can't go, "unread" one that also can't be read, "unfinished" one whose undo left something. */
  it.each((["kept", "unread", "unfinished"] as const).flatMap(t => [[t, "the same run"], [t, "a later start"]] as const))("stays gone when it's %s and more days are set in %s", async (how, where) => {
    const orders: Orders = await Orders.createAsync();
    let journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    const file: string = path.join(orders.history, `${entry.id}.json`);
    await journal.closeAsync();
    await ageAsync(orders, entry.id, 2, { isUndoing: how === "unfinished" });
    if (how === "unfinished")
      await writeFile(path.join(orders.work, `kept-by-undo-${entry.id.slice(0, 8)}-0-a.txt`), "by the person");
    steps.before = async (operation, t) => {
      if (operation === "rm" && t === file || operation === "readFile" && t === file && how === "unread")
        throw failure("EIO");
    };
    journal = await orders.startAsync();
    assert.equal((await journal.listAsync()).length, how === "unread" ? 0 : 1);

    orders.days = 1;
    await journal.limitAsync();
    assert.ok((await readdir(orders.history)).includes(`${entry.id}.json`));
    if (where === "the same run") {
      orders.days = 14;
      await journal.limitAsync();
      await orders.requireGoneAsync(journal, entry);
    }
    await journal.closeAsync();
    orders.days = 14;
    if (how === "unread")
      steps.before = null;

    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });

  it("stays gone when fewer days were set while the app was away", async () => {
    const orders: Orders = await Orders.createAsync();
    let journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    const file: string = path.join(orders.history, `${entry.id}.json`);
    await journal.closeAsync();
    await ageAsync(orders, entry.id, 2);
    steps.before = async (operation, t) => {
      if (operation === "rm" && t === file)
        throw failure("EIO");
    };
    orders.days = 1;
    journal = await orders.startAsync();
    await orders.requireGoneAsync(journal, entry);
    await journal.closeAsync();
    orders.days = 14;

    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });

  it("keeps a later command when the clock was ahead as fewer days were set", async () => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const old: IJournalEntry = await orders.recordAsync(journal);
    await orders.requireUndoneAsync(journal, old);
    moveClock(100);
    orders.days = 1;
    await journal.limitAsync();
    vi.useRealTimers();

    const entry: IJournalEntry = await orders.recordAsync(journal);

    assert.deepEqual((await journal.listAsync()).map(t => t.id), [entry.id]);
    await orders.requireUndoneAsync(await orders.startAsync(), entry);
  });

  const keepsFile = (orders: Orders, entry: IJournalEntry): void => {
    steps.before = async (operation, file) => {
      if (operation === "rm" && file === path.join(orders.history, `${entry.id}.json`))
        throw failure("EIO");
    };
  };

  it.each(["before", "after"] as const)("stays gone in a first run when it got too old %s fewer days were set, and more days are set then", async when => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    keepsFile(orders, entry);
    if (when === "before")
      moveClock(2);
    orders.days = 1;
    await journal.limitAsync();
    assert.equal((await journal.listAsync()).length, when === "before" ? 0 : 1);
    if (when === "after")
      moveClock(2);

    orders.days = 14;
    await journal.limitAsync();

    await orders.requireGoneAsync(journal, entry);
    assert.ok((await readdir(orders.history)).includes(`${entry.id}.json`));
    await journal.closeAsync();
    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });

  it("stays gone when fewer days and then more are set while an earlier removal still runs", async () => {
    const orders: Orders = await Orders.createAsync();
    let journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    await journal.closeAsync();
    const other: string = "11111111-1111-4111-8111-111111111111";
    await cp(path.join(orders.history, `${entry.id}.json`), path.join(orders.history, `${other}.json`));
    await cp(path.join(orders.history, `${entry.id}.pack`), path.join(orders.history, `${other}.pack`));
    await ageAsync(orders, other, 13);
    journal = await orders.startAsync();
    assert.equal((await journal.listAsync()).length, 2);
    const [removing, go]: readonly PromiseWithResolvers<void>[] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    steps.before = async (operation, file) => {
      if (operation === "rm" && file === path.join(orders.history, `${other}.json`)) {
        removing!.resolve();
        await go!.promise;
      }
      if (operation === "rm" && file === path.join(orders.history, `${entry.id}.json`))
        throw failure("EIO");
    };
    moveClock(2);

    const first: Promise<void> = journal.limitAsync();
    await removing!.promise;
    orders.days = 1;
    const second: Promise<void> = journal.limitAsync();
    orders.days = 14;
    const third: Promise<void> = journal.limitAsync();
    go!.resolve();
    await Promise.all([first, second, third]);

    await orders.requireGoneAsync(journal, entry);
    await journal.closeAsync();
    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });

  it("stays gone when the clock is set back after a start found it too old", async () => {
    const orders: Orders = await Orders.createAsync();
    let journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    await journal.closeAsync();
    keepsFile(orders, entry);
    moveClock(15);
    journal = await orders.startAsync();
    await orders.requireGoneAsync(journal, entry);
    await journal.closeAsync();
    vi.useRealTimers();

    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });

  it("stays as long as more days say, when it wasn't too old yet", async () => {
    const orders: Orders = await Orders.createAsync();
    let journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    orders.days = 30;
    await journal.limitAsync();
    await journal.closeAsync();
    moveClock(20);
    journal = await orders.startAsync();

    await orders.requireUndoneAsync(journal, entry);
  });
});

describe("An undo and a crash", () => {
  it.each(moments)("leaves the files whole, and the command can be undone after it: %s", async moment => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);

    await orders.undoAsync(journal, entry, moment, () => Promise.resolve(), true);
    steps.before = null;
    const next: SnapshotJournal = await orders.startAsync();

    await requireWholeAsync(orders);
    await orders.requireUndoneAsync(next, entry);
    await orders.requireUndoneAsync(await orders.startAsync(), entry);
  });

  it.each(moments)("keeps the undo when the app is started again as usual: %s", async moment => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);

    if (moment === "Before") {
      await journal.closeAsync();
      await orders.requireUndoneAsync(await orders.startAsync(), entry);
      return;
    }
    let closing: Promise<void> = Promise.resolve();
    const result: IUndoResult | null = await orders.undoAsync(journal, entry, moment, async () => {
      closing = journal.closeAsync();
    });
    await closing;

    await requireWholeAsync(orders);
    assert.equal(result?.undone, "gone.txt" in await orders.filesAsync());
    await orders.requireUndoneAsync(await orders.startAsync(), entry);
  });
});

describe("An undo and a damaged period", () => {
  it("doesn't end the undo of a healthy one when a start can't write it, as on a full disk", async () => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    await journal.closeAsync();
    steps.before = async (operation, file) => {
      if (operation === "rename" && path.basename(file) === period)
        throw failure("ENOSPC");
    };
    await (await orders.startAsync()).closeAsync();
    steps.before = null;

    await orders.requireUndoneAsync(await orders.startAsync(), entry);
  });

  const damages = ["missing", "empty", "cut off", "without an id", "unreadable"] as const;

  async function damageAsync(orders: Orders, how: typeof damages[number]): Promise<void> {
    const file: string = path.join(orders.history, period);
    const text: string = await readFile(file, "utf8");
    if (how === "missing")
      await rm(file);
    else if (how !== "unreadable")
      await writeFile(file, how === "empty" ? "" : how === "cut off" ? text.slice(0, 20) : text.replace(/"id":"[^"]*"/u, `"id":"x"`));
  }

  it.each(moments.flatMap(t => damages.map(u => [u, t] as const)))("shows and undoes nothing after a start when the file is %s, and leaves the files whole: %s", async (how, moment) => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);

    await orders.undoAsync(journal, entry, moment, () => damageAsync(orders, how), true);
    steps.before = async (operation, file) => {
      if (how === "unreadable" && operation === "readFile" && path.basename(file) === period)
        throw failure("EIO");
    };
    const next: SnapshotJournal = await orders.startAsync();
    steps.before = null;

    await requireWholeAsync(orders);
    await orders.requireGoneAsync(next, entry);
    assert.deepEqual(await orders.keptAsync(), []);
    // The new period holds from then on.
    const last: SnapshotJournal = await orders.startAsync();
    await orders.requireGoneAsync(last, entry);
    await writeFile(path.join(orders.work, "a.txt"), "a");
    await writeFile(path.join(orders.work, "gone.txt"), "gone");
    await rm(path.join(orders.work, "made.txt"), { force: true });
    const later: IJournalEntry = await orders.recordAsync(last);
    await orders.requireUndoneAsync(await orders.startAsync(), later);
  });

  it("holds for every later start, also when the first one could read neither the period nor the command", async () => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    await journal.closeAsync();
    steps.before = async (operation, file) => {
      if (operation === "readFile" && path.dirname(file) === orders.history)
        throw failure("EIO");
    };
    await (await orders.startAsync()).closeAsync();
    steps.before = null;

    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });

  it.each(moments)("goes on in the same run, which knows its period: %s", async moment => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);

    const result: IUndoResult | null = await orders.undoAsync(journal, entry, moment, () => damageAsync(orders, "empty"));

    assert.deepEqual([result?.undone, await orders.filesAsync()], [true, before]);
  });
});

describe("The commands an earlier version kept", () => {
  /** The history as a version without periods leaves it. */
  async function leaveAsync(cleared: string | null = null): Promise<{ readonly orders: Orders; readonly entry: IJournalEntry; readonly earlier: string }> {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    await journal.closeAsync();
    const file: string = path.join(orders.history, `${entry.id}.json`);
    const kept = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    delete kept["period"];
    await writeFile(file, JSON.stringify(kept));
    await rm(path.join(orders.history, period));
    const earlier: string = path.join(orders.root, "earlier");
    if (!Object.isNull(cleared))
      await writeFile(path.join(orders.history, "cleared"), cleared);
    const { rename } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    await rename(orders.history, earlier);
    return { orders, entry, earlier };
  }

  it("are taken over once, and can be undone after a restart too", async () => {
    const { orders, entry } = await leaveAsync();
    await orders.startAsync();

    await orders.requireUndoneAsync(await orders.startAsync(), entry);

    assert.deepEqual((await readdir(orders.root)).filter(t => t === "earlier"), []);
  });

  it("don't come back once undo was switched off, also not when the period is lost then", async () => {
    const { orders, entry } = await leaveAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    steps.before = async (operation, file) => {
      if (operation === "rm" && path.basename(file).startsWith(entry.id))
        throw failure("EIO");
    };
    await journal.clearAsync().catch(() => undefined);
    steps.before = null;
    await rm(path.join(orders.history, period));

    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });

  it("aren't taken over when that version couldn't end a clear", async () => {
    const { orders, entry } = await leaveAsync(new Date().toISOString());

    await orders.requireGoneAsync(await orders.startAsync(), entry);
    await orders.requireGoneAsync(await orders.startAsync(), entry);

    assert.deepEqual(await readdir(orders.history), [period]);
  });

  it.each(["period", "history"])("are taken over by the next start when the first one was cut off before it wrote %s", async at => {
    const { orders, entry } = await leaveAsync();
    steps.before = async (operation, file) => {
      if (operation === "rename" && path.basename(file) === at)
        throw failure("EIO");
    };
    const cut: SnapshotJournal = orders.newJournal();
    await assert.rejects(cut.openAsync());
    steps.before = null;

    await orders.requireUndoneAsync(await orders.startAsync(), entry);
  });

  it.each(["period", "history"])("don't come back when undo is switched off while they can't be taken over yet: %s", async at => {
    const { orders, entry } = await leaveAsync();
    let left: number = 2;
    steps.before = async (operation, file) => {
      if (operation === "rename" && path.basename(file) === at && left-- > 0)
        throw failure("ENOSPC");
    };
    const journal: SnapshotJournal = orders.newJournal();
    await assert.rejects(journal.openAsync());

    await journal.clearAsync();
    steps.before = null;

    await orders.requireGoneAsync(await orders.startAsync(), entry);
    await orders.requireGoneAsync(await orders.startAsync(), entry);
  });
});

describe("A command that removes a file again that undo put back", () => {
  it.each([false, true])("can be undone again, after a restart too: %s", async isAnew => {
    const orders: Orders = await Orders.createAsync();
    let journal: SnapshotJournal = await orders.startAsync();
    for (let round: number = 0; round < 3; round++) {
      const entry: IJournalEntry = await orders.recordAsync(journal);
      assert.deepEqual(entry.changes.map(t => path.basename(t.path)), ["a.txt", "gone.txt", "made.txt"]);
      await orders.requireUndoneAsync(journal, entry);
      if (isAnew) {
        await journal.closeAsync();
        journal = await orders.startAsync();
      }
    }
  });

  it("can be undone again in a folder reached through a link", async () => {
    const orders: Orders = await Orders.createAsync();
    const linked: string = path.join(orders.root, "linked");
    await symlink(orders.work, linked, "junction");
    const journal: SnapshotJournal = await orders.startAsync();
    await journal.prepareAsync(linked);
    for (let round: number = 0; round < 3; round++) {
      const id: string = await journal.beginAsync("terminal", linked, "rm gone.txt", Date.now());
      await rm(path.join(orders.work, "gone.txt"));
      const entry: IJournalEntry = await journal.endAsync(id);
      assert.deepEqual([entry.changes.map(t => path.basename(t.path)), (await journal.undoAsync(id, entry.endedAt)).undone], [["gone.txt"], true]);
      assert.deepEqual(await orders.filesAsync(), before);
    }
  });

  it("can be undone when it removes both names of a file, one after the other", async () => {
    const orders: Orders = await Orders.createAsync();
    await link(path.join(orders.work, "a.txt"), path.join(orders.work, "b.txt"));
    const journal: SnapshotJournal = await orders.startAsync();
    await journal.prepareAsync(orders.work);
    const id: string = await journal.beginAsync("terminal", orders.work, "make", Date.now());
    await rm(path.join(orders.work, "a.txt"));
    await rm(path.join(orders.work, "b.txt"));
    const entry: IJournalEntry = await journal.endAsync(id);

    assert.equal((await journal.undoAsync(id, entry.endedAt)).undone, true);
    assert.deepEqual(await orders.filesAsync(), { ...before, "b.txt": "a" });
  });
});

describe("Two at once", () => {
  it("lets every command go when undo is switched off twice while the first one still writes its period", async () => {
    const orders: Orders = await Orders.createAsync();
    const journal: SnapshotJournal = await orders.startAsync();
    const entry: IJournalEntry = await orders.recordAsync(journal);
    const [writing, go]: readonly PromiseWithResolvers<void>[] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let isFirst: boolean = true;
    steps.before = async (operation, file) => {
      if (operation !== "rename" || path.basename(file) !== period || !isFirst)
        return;
      isFirst = false;
      writing!.resolve();
      await go!.promise;
    };

    const first: Promise<void> = journal.clearAsync();
    await writing!.promise;
    const second: Promise<void> = journal.clearAsync();
    go!.resolve();
    await Promise.all([first, second]);
    steps.before = null;
    await writeFile(path.join(orders.work, "a.txt"), "a");
    await writeFile(path.join(orders.work, "gone.txt"), "gone");
    await rm(path.join(orders.work, "made.txt"));
    const later: IJournalEntry = await orders.recordAsync(journal);
    const next: SnapshotJournal = await orders.startAsync();

    assert.deepEqual((await next.listAsync()).map(t => t.id), [later.id]);
    assert.equal((await next.undoAsync(entry.id, entry.endedAt)).refusal, "Unknown");
  });
});
