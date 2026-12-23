/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it, vi } from "vitest";

import { ReadDroppedException } from "../../src/exceptions/read-dropped.exception.ts";
import { FolderEntry } from "../../src/models/folder-entry.ts";
import { UnlinkedText } from "../../src/models/unlinked-text.ts";
import { SharedReads } from "../../src/services/shared-reads.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";

const OPEN: AbortSignal = new AbortController().signal;

describe("SharedReads", () => {
  it("shares one read of a folder's entries between callers while it runs", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    reader.folders.add("/work/src");
    reader.files.set("/work/a.txt", String.empty);
    const reads: SharedReads = new SharedReads(reader);

    const first: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/work", true, OPEN);
    const second: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/work", true, OPEN);

    assert.equal(second, first);
    assert.deepEqual(await first, [new FolderEntry("src", true), new FolderEntry("a.txt", false)]);
    assert.deepEqual(reader.listed, ["/work"]);
  });

  it("keeps a read that follows links apart from one of the same folder that doesn't", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    reader.links.set("/work/current", true);
    const reads: SharedReads = new SharedReads(reader);

    const followed: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/work", true, OPEN);
    const unfollowed: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/work", false, OPEN);

    assert.equal(reads.readEntriesAsync("/work", false, OPEN), unfollowed);
    assert.deepEqual([await followed, await unfollowed], [[new FolderEntry("current", true)], [new FolderEntry("current", false, true)]]);
  });

  it("shares one read of a text and one of a program check per path while each runs", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    reader.files.set("/etc/shells", "/bin/bash\n");
    const reads: SharedReads = new SharedReads(reader);

    const text: Promise<string | null> = reads.readTextOrNullAsync("/etc/shells", OPEN);
    const program: Promise<boolean> = reads.isProgramAsync("/etc/shells", OPEN);

    assert.equal(reads.readTextOrNullAsync("/etc/shells", OPEN), text);
    assert.equal(reads.isProgramAsync("/etc/shells", OPEN), program);
    assert.notEqual(reads.readTextOrNullAsync("/etc/passwd", OPEN), text);
    assert.notEqual(reads.isProgramAsync("/bin/bash", OPEN), program);
    assert.equal(await text, "/bin/bash\n");
    assert.equal(await program, true);
  });

  it("shares one read of a real path per path while it runs, and reads a failure with a system error code as none, but passes on a fault of its own", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    reader.realPaths.set("C:\\PROGRA~1", "C:\\Program Files");
    reader.realPathFailures.set("R:\\", Object.assign(new Error("EISDIR: illegal operation on a directory"), { code: "EISDIR" }));
    reader.realPathFailures.set("V:\\", Object.assign(new Error("UNKNOWN: unknown error"), { code: "UNKNOWN" }));
    reader.realPathFailures.set("B:\\", new TypeError("broken"));
    const reads: SharedReads = new SharedReads(reader);

    const real: Promise<string | null> = reads.readRealPathOrNullAsync("C:\\PROGRA~1", OPEN);

    assert.equal(reads.readRealPathOrNullAsync("C:\\PROGRA~1", OPEN), real);
    assert.deepEqual([await real, await reads.readRealPathOrNullAsync("R:\\", OPEN), await reads.readRealPathOrNullAsync("V:\\", OPEN),
      await reads.readRealPathOrNullAsync("C:\\GONE~1", OPEN)], ["C:\\Program Files", null, null, null]);
    await assert.rejects(reads.readRealPathOrNullAsync("B:\\", OPEN), TypeError);
  });

  it("starts a new read of a path once the last one ended", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    const reads: SharedReads = new SharedReads(reader);
    const first: Promise<string | null> = reads.readTextOrNullAsync("/work/a.txt", OPEN);
    await first;
    reader.files.set("/work/a.txt", "changed");

    const second: Promise<string | null> = reads.readTextOrNullAsync("/work/a.txt", OPEN);

    assert.notEqual(second, first);
    assert.equal(await second, "changed");
    assert.deepEqual(reader.listed, ["/work/a.txt", "/work/a.txt"]);
  });

  it("shares a failed read's failure, and reads again after it", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    const stall: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    reader.stalled.set("/locked", stall.promise);
    const reads: SharedReads = new SharedReads(reader);
    const first: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/locked", true, OPEN);
    const second: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/locked", true, OPEN);

    stall.reject(new Error("EACCES"));

    await assert.rejects(first, new Error("EACCES"));
    await assert.rejects(second, new Error("EACCES"));
    reader.stalled.delete("/locked");
    assert.deepEqual(await reads.readEntriesAsync("/locked", true, OPEN), []);
    assert.deepEqual(reader.listed, ["/locked", "/locked"]);
  });

  it("runs at most two reads at once, starts the others in the order asked as each ends, and lets a started read finish though its caller stops", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    const stall: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    reader.stalled.set("/a", stall.promise);
    reader.stalled.set("/b", stall.promise);
    reader.folders.add("/a/src");
    const reads: SharedReads = new SharedReads(reader);
    const stopping: AbortController = new AbortController();

    const all: readonly Promise<readonly FolderEntry[]>[] = [reads.readEntriesAsync("/a", true, stopping.signal), ...["/b", "/c", "/d"]
      .map(t => reads.readEntriesAsync(t, true, OPEN))];
    const whileHeld: readonly string[] = [...reader.listed];
    stopping.abort();
    stall.resolve();
    const answers: readonly (readonly FolderEntry[])[] = await Promise.all(all);

    assert.deepEqual([whileHeld, reader.listed, answers[0]], [["/a", "/b"], ["/a", "/b", "/c", "/d"], [new FolderEntry("src", true)]]);
  });

  it("drops a read that hasn't started once every caller waiting for it stops, and starts the next one in its place", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    const stall: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    reader.stalled.set("/a", stall.promise);
    reader.stalled.set("/b", stall.promise);
    const reads: SharedReads = new SharedReads(reader);
    const first: AbortController = new AbortController();
    const second: AbortController = new AbortController();
    const held: readonly Promise<readonly FolderEntry[]>[] = [reads.readEntriesAsync("/a", true, OPEN), reads.readEntriesAsync("/b", true, OPEN)];
    const dropped: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/c", true, first.signal);
    const shared: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/c", true, second.signal);
    const next: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/d", true, OPEN);

    first.abort();
    const afterFirst: string = await Promise.race([dropped.then(() => "settled", () => "settled"), Promise.resolve("waiting")]);
    second.abort();
    await assert.rejects(dropped, ReadDroppedException);
    stall.resolve();
    await Promise.all([...held, next]);

    assert.deepEqual([afterFirst, shared === dropped, reader.listed], ["waiting", true, ["/a", "/b", "/d"]]);
  });

  it("keeps a read that ended after a caller stopped waiting for 10 seconds, then reads again", async () => {
    vi.useFakeTimers();
    try {
      const reader: FakeFileSystemReader = new FakeFileSystemReader();
      const stall: PromiseWithResolvers<void> = Promise.withResolvers<void>();
      reader.stalled.set("/work", stall.promise);
      const reads: SharedReads = new SharedReads(reader);
      const stopping: AbortController = new AbortController();
      const late: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/work", true, stopping.signal);

      stopping.abort();
      stall.resolve();
      await late;
      await vi.advanceTimersByTimeAsync(9_999);
      const kept: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/work", true, OPEN);
      await vi.advanceTimersByTimeAsync(1);
      const again: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/work", true, OPEN);
      await again;

      assert.deepEqual([kept === late, again === late, reader.listed], [true, false, ["/work", "/work"]]);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("keeps no late read that failed", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    const stall: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    reader.stalled.set("/work", stall.promise);
    const reads: SharedReads = new SharedReads(reader);
    const stopping: AbortController = new AbortController();
    const late: Promise<readonly FolderEntry[]> = reads.readEntriesAsync("/work", true, stopping.signal);

    stopping.abort();
    stall.reject(new Error("EIO"));
    await assert.rejects(late, new Error("EIO"));
    reader.stalled.delete("/work");

    assert.deepEqual([await reads.readEntriesAsync("/work", true, OPEN), reader.listed], [[], ["/work", "/work"]]);
  });

  it("keeps no late read that a file system error answered as empty, so the next caller reads again, but keeps a missing file as one", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    reader.files.set("/work/run.sh", "echo hi");
    reader.realPaths.set("/work", "/real");
    reader.realPathFailures.set("/work", Object.assign(new Error("EIO"), { code: "EIO" }));
    const reads: SharedReads = new SharedReads(reader);
    const readLateAsync = async <T>(path: string, read: (signal: AbortSignal) => Promise<T>): Promise<readonly T[]> => {
      const stall: PromiseWithResolvers<void> = Promise.withResolvers<void>();
      const stopping: AbortController = new AbortController();
      reader.stalled.set(path, stall.promise);
      const late: Promise<T> = read(stopping.signal);
      stopping.abort();
      stall.resolve();
      const answer: T = await late;
      reader.stalled.clear();
      reader.unreadable.clear();
      reader.realPathFailures.clear();
      return [answer, await read(OPEN)];
    };

    reader.unreadable.add("/work");
    const entries: readonly unknown[] = await readLateAsync("/work", t => reads.readEntriesAsync("/work", true, t));
    reader.unreadable.add("/work");
    const unlinkedEntries: readonly unknown[] = await readLateAsync("/work", t => reads.readUnlinkedEntriesAsync("/", "/work", t));
    reader.unreadable.add("/work/run.sh");
    const text: readonly unknown[] = await readLateAsync("/work/run.sh", t => reads.readTextOrNullAsync("/work/run.sh", t));
    reader.unreadable.add("/work/run.sh");
    const unlinkedText: readonly unknown[] = await readLateAsync("/work/run.sh", t => reads.readUnlinkedTextAsync("/work/run.sh", t));
    reader.unreadable.add("/work/run.sh");
    const program: readonly unknown[] = await readLateAsync("/work/run.sh", t => reads.isProgramAsync("/work/run.sh", t));
    reader.realPathFailures.set("/work", Object.assign(new Error("EIO"), { code: "EIO" }));
    const realPath: readonly unknown[] = await readLateAsync("/work", t => reads.readRealPathOrNullAsync("/work", t));
    reader.listed.length = 0;
    const missing: readonly unknown[] = await readLateAsync("/work/gone", t => reads.readTextOrNullAsync("/work/gone", t));

    const listed: readonly FolderEntry[] = [new FolderEntry("run.sh", false)];
    assert.deepEqual([entries, unlinkedEntries, text, unlinkedText, program, realPath, missing, reader.listed], [[[], listed], [[], listed], [null, "echo hi"],
      [new UnlinkedText(null), new UnlinkedText("echo hi")], [false, true], [null, "/real"], [null, null], ["/work/gone"]]);
  });

  it("reads a file and a folder only when neither is a link nor under one, and keeps a late read's answer rather than its check's, so a link made since isn't opened", async () => {
    vi.useFakeTimers();
    try {
      const reader: FakeFileSystemReader = new FakeFileSystemReader();
      reader.refusesTargets = true;
      reader.files.set("/work/package.json", "{}");
      reader.files.set("/work/node_modules/.bin/tsc", String.empty);
      const reads: SharedReads = new SharedReads(reader);
      const stall: PromiseWithResolvers<void> = Promise.withResolvers<void>();
      reader.stalledLinkChecks.set("/work/package.json", stall.promise);
      reader.stalledLinkChecks.set("/work/node_modules", stall.promise);
      const stopping: AbortController = new AbortController();
      const readAll = (signal: AbortSignal): Promise<readonly unknown[]> => Promise.all([reads.readUnlinkedTextAsync("/work/package.json", signal),
        reads.readUnlinkedEntriesAsync("/work/node_modules", "/work/node_modules/.bin", signal)]);

      const late: Promise<readonly unknown[]> = readAll(stopping.signal);
      stopping.abort();
      stall.resolve();
      const answers: readonly unknown[] = await late;
      reader.links.set("/work/package.json", false);
      reader.links.set("/work/node_modules", true);
      const kept: readonly unknown[] = await readAll(OPEN);
      await vi.advanceTimersByTimeAsync(10_000);
      const linked: readonly unknown[] = await readAll(OPEN);
      reader.links.clear();
      reader.links.set("/work/node_modules/.bin", true);
      const linkedBin: readonly unknown[] = await readAll(OPEN);

      const whole: readonly unknown[] = [new UnlinkedText("{}"), [new FolderEntry("tsc", false)]];
      assert.deepEqual([answers, kept, linked, linkedBin], [whole, whole, [new UnlinkedText(null, true), []], [new UnlinkedText("{}"), []]]);
      assert.deepEqual(reader.listed, ["/work/package.json", "/work/node_modules/.bin", "/work/package.json"]);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("refuses a read asked for by a caller that already stopped, and starts nothing", async () => {
    const reader: FakeFileSystemReader = new FakeFileSystemReader();
    const reads: SharedReads = new SharedReads(reader);
    const stopped: AbortController = new AbortController();
    stopped.abort();

    await assert.rejects(reads.readTextOrNullAsync("/work/a.txt", stopped.signal), ReadDroppedException);
    assert.deepEqual(reader.listed, []);
  });
});
