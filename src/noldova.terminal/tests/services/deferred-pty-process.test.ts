/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import type { ForegroundProcess } from "@noldova/desktop.runtime";
import { afterEach, describe, it, vi } from "vitest";

import { StartedShellNotEndedException } from "../../src/exceptions/started-shell-not-ended.exception.ts";
import type { IPtyExitEvent } from "../../src/interfaces/i-pty-exit-event.ts";
import type { IPtyProcess } from "../../src/interfaces/i-pty-process.ts";
import { DeferredPtyProcess } from "../../src/services/deferred-pty-process.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";

class Starter {
  public readonly sizes: string[] = [];
  public readonly data: string[] = [];
  public readonly exits: IPtyExitEvent[] = [];
  public readonly failures: unknown[] = [];
  public readonly process: FakePtyProcess = new FakePtyProcess(7);
  public held: PromiseWithResolvers<IPtyProcess> | null = null;
  public failure: Error | null = null;

  public readonly startAsync = (columns: number, rows: number): Promise<IPtyProcess> => {
    this.sizes.push(`${columns}x${rows}`);
    return !Object.isNull(this.failure) ? Promise.reject(this.failure) : this.held?.promise ?? Promise.resolve(this.process);
  };

  public startedAsync(): Promise<void> {
    return this.process.waitUntilReadAsync();
  }

  public create(): DeferredPtyProcess {
    const deferred: DeferredPtyProcess = new DeferredPtyProcess(this.startAsync, 80, 24, t => this.failures.push(t));
    deferred.onData(t => this.data.push(t));
    deferred.onExit(t => this.exits.push(t));
    return deferred;
  }
}

class SizeCase {
  public readonly label: string;
  public readonly lastColumns: number;
  public readonly sizes: readonly string[];

  public constructor(label: string, lastColumns: number, sizes: readonly string[]) {
    this.label = label;
    this.lastColumns = lastColumns;
    this.sizes = sizes;
  }
}

describe("DeferredPtyProcess", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts its shell at the size a resize recorded, then passes on its output, exit, writes and sizes, and drops what was written before", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    const data: string[] = starter.data;
    const exits: IPtyExitEvent[] = starter.exits;
    const dropped: string[] = [];
    deferred.onData(t => dropped.push(t)).dispose();
    deferred.onExit(t => dropped.push(String(t.exitCode))).dispose();

    deferred.write("early");
    const pidBefore: number | null = deferred.pid;
    deferred.resize(120, 30);
    deferred.start();
    await starter.startedAsync();
    deferred.write("ls\r");
    deferred.resize(100, 30);
    starter.process.emitData("out");
    starter.process.exit(3);

    assert.deepEqual([pidBefore, starter.sizes, starter.process.writes, starter.process.sizes, data, exits, dropped],
      [null, ["120x30"], ["ls\r"], ["100x30"], ["out"], [{ exitCode: 3 }], []]);
    assert.equal(await deferred.endAsync(), true);
  });

  it("types what was written before its shell ran into it once, in order and at its last size, when told to keep it", async () => {
    const starter: Starter = new Starter();
    starter.held = Promise.withResolvers<IPtyProcess>();
    const deferred: DeferredPtyProcess = starter.create();

    deferred.keepInput(t => deferred.write(t));
    deferred.write("echo ");
    deferred.start();
    deferred.write("date");
    deferred.resize(120, 30);
    starter.held.resolve(starter.process);
    await vi.waitFor(() => assert.equal(starter.process.writes.length, 2));
    deferred.write("\r");

    assert.deepEqual([starter.process.writes, starter.process.sizes, starter.failures], [["echo ", "date", "\r"], ["120x30"], []]);
    assert.equal(await deferred.endAsync(), true);
  });

  it("forgets the input it kept, and what comes after it before its shell runs, once told to", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    deferred.keepInput(t => deferred.write(t));
    deferred.write("a");
    deferred.dropInput();
    deferred.write("b");

    deferred.start();
    await starter.startedAsync();
    await vi.waitFor(() => assert.notEqual(deferred.pid, null));
    deferred.write("c");

    assert.deepEqual([deferred.isKeepingInput, starter.process.writes], [false, ["c"]]);
    await deferred.endAsync();
  });

  it("keeps input until its shell runs, when told to, and not once that shell refused some", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    const kept: boolean[] = [deferred.isKeepingInput];
    deferred.keepInput((_data, failed) => {
      kept.push(deferred.isKeepingInput);
      failed(new Error("write failed"));
    });
    kept.push(deferred.isKeepingInput);

    deferred.write("a");
    deferred.start();
    await starter.startedAsync();
    await vi.waitFor(() => assert.equal(kept.length, 3));

    assert.deepEqual([...kept, deferred.isKeepingInput], [false, true, false, false]);
    await deferred.endAsync();
  });

  it("gives what it kept only once the output from before it listened has passed", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    const order: string[] = [];
    starter.process.early = "asks";
    deferred.onData(t => order.push(t));

    deferred.keepInput(t => order.push(t));
    deferred.write("echo ");
    deferred.start();
    await vi.waitFor(() => assert.equal(order.length, 2));

    assert.deepEqual([order, starter.process.writes], [["asks", "echo "], []]);
    assert.equal(await deferred.endAsync(), true);
  });

  it("ends a shell that refuses what was kept, tells why once, and types nothing more into it", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    const refusal: Error = new Error("write failed");
    starter.process.onWrite = () => {
      if (starter.process.writes.length === 2)
        throw refusal;
    };
    const exited: Promise<void> = new Promise<void>(resolve => deferred.onExit(() => resolve()));

    deferred.keepInput(t => deferred.write(t));
    for (const data of ["echo ", "date", "\r"])
      deferred.write(data);
    deferred.start();
    await exited;

    assert.deepEqual([await deferred.endAsync(), starter.process.writes, starter.failures, starter.exits],
      [true, ["echo ", "date"], [refusal], [{ exitCode: 0, signal: 1 }]]);
  });

  it("gives a shell that refused what was kept and doesn't end no more input or size, and tells both", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    const refusal: Error = new Error("write failed");
    starter.process.isEndable = false;
    starter.process.onWrite = () => {
      throw refusal;
    };

    deferred.keepInput(t => deferred.write(t));
    deferred.write("echo ");
    deferred.start();
    await vi.waitFor(() => assert.equal(starter.failures.length, 2));
    deferred.write("rm\r");
    deferred.resize(120, 30);

    assert.deepEqual([starter.process.writes, starter.process.sizes, starter.exits], [["echo "], [], []]);
    assert.deepEqual(starter.failures, [refusal, new StartedShellNotEndedException(7, false)]);
    assert.equal(await deferred.endAsync(), false);
  });

  it("tells also why a shell that refused what was kept couldn't be ended", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    const refusal: Error = new Error("write failed");
    const stuck: Error = new Error("end failed");
    starter.process.onWrite = () => {
      throw refusal;
    };
    vi.spyOn(starter.process, "endAsync").mockRejectedValue(stuck);

    deferred.keepInput(t => deferred.write(t));
    deferred.write("echo ");
    deferred.start();
    await vi.waitFor(() => assert.equal(starter.failures.length, 2));

    assert.deepEqual([starter.failures, starter.exits], [[refusal, stuck], []]);
    await assert.rejects(deferred.endAsync(), stuck);
  });

  it("types nothing it kept into a shell that was still starting when it was ended", async () => {
    const starter: Starter = new Starter();
    starter.held = Promise.withResolvers<IPtyProcess>();
    const deferred: DeferredPtyProcess = starter.create();

    deferred.keepInput(t => deferred.write(t));
    deferred.write("echo ");
    deferred.start();
    const ending: Promise<boolean> = deferred.endAsync();
    deferred.write("date\r");
    starter.held.resolve(starter.process);

    assert.deepEqual([await ending, starter.process.ends, starter.process.writes], [true, 1, []]);
  });

  it("only records a resize while its shell waits, and starts it at the last size recorded", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();

    deferred.resize(120, 30);
    deferred.resize(66, 10);
    const startedBefore: boolean = deferred.hasStarted;
    const sizesBefore: readonly string[] = [...starter.sizes];
    deferred.start();
    await starter.startedAsync();

    assert.deepEqual([startedBefore, sizesBefore, starter.sizes, starter.process.sizes], [false, [], ["66x10"], []]);
    assert.equal(await deferred.endAsync(), true);
  });

  it("was ended by force, and lives on without the app, only when its started shell was and does", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    starter.process.isEndForced = true;
    starter.process.isLasting = true;

    const before: readonly boolean[] = [deferred.isEndForced, deferred.isLasting];
    deferred.start();
    await starter.startedAsync();

    assert.deepEqual([...before, deferred.isEndForced, deferred.isLasting], [false, false, true, true]);
    assert.equal(await deferred.endAsync(), true);
  });

  it("has no foreground process until its shell starts, then its shell's", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    starter.process.foregroundProcessGroup = 42;

    const before: ForegroundProcess | null = await deferred.readForegroundProcessAsync();
    starter.process.commandPromptFolder = "C:\\work";
    const folderBefore: string | null = await deferred.readCommandPromptFolderAsync();
    deferred.resize(120, 30);
    deferred.start();
    await starter.startedAsync();

    assert.deepEqual([folderBefore, await deferred.readCommandPromptFolderAsync()], [null, "C:\\work"]);
    assert.deepEqual([before, deferred.pid, (await deferred.readForegroundProcessAsync())?.group], [null, 7, 42]);
    assert.equal(await deferred.endAsync(), true);
  });

  it("waits for a resize or a start however long it takes, then starts its shell at the size it opened with, once", async () => {
    vi.useFakeTimers();
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();

    await vi.advanceTimersByTimeAsync(60_000);
    const sizesBefore: readonly string[] = [...starter.sizes];
    const startedBefore: boolean = deferred.hasStarted;
    const timersBefore: number = vi.getTimerCount();
    deferred.start();
    deferred.start();

    assert.deepEqual([sizesBefore, startedBefore, timersBefore, starter.sizes, deferred.hasStarted], [[], false, 0, ["80x24"], true]);
  });

  it("holds a pause until its shell starts, but not one a resume lifted, and passes on later ones", async () => {
    const paused: Starter = new Starter();
    const pausedProcess: DeferredPtyProcess = paused.create();
    const resumed: Starter = new Starter();
    const resumedProcess: DeferredPtyProcess = resumed.create();

    pausedProcess.pause();
    resumedProcess.pause();
    resumedProcess.resume();
    pausedProcess.start();
    resumedProcess.start();
    await Promise.all([paused.startedAsync(), resumed.startedAsync()]);
    pausedProcess.resume();

    assert.deepEqual([pausedProcess.pid, resumedProcess.pid, paused.process.pauses, paused.process.resumes, resumed.process.pauses, resumed.process.resumes], [7, 7, 1, 1, 0, 0]);
  });

  for (const { label, lastColumns, sizes } of [new SizeCase("another size", 100, ["100x30"]), new SizeCase("the size it started at", 120, [])])
    it(`starts its shell once, and gives it ${label} that came while it started once it has`, async () => {
      const starter: Starter = new Starter();
      starter.held = Promise.withResolvers<IPtyProcess>();
      const deferred: DeferredPtyProcess = starter.create();

      deferred.resize(120, 30);
      deferred.start();
      deferred.resize(lastColumns, 30);
      deferred.start();
      starter.held.resolve(starter.process);
      await starter.startedAsync();

      assert.deepEqual([deferred.pid, starter.sizes, starter.process.sizes], [7, ["120x30"], sizes]);
    });

  it("never starts its shell once ended first, exiting at once with no code, once", async () => {
    const starter: Starter = new Starter();
    const deferred: DeferredPtyProcess = starter.create();
    const exits: IPtyExitEvent[] = starter.exits;

    const ended: boolean = await deferred.endAsync();
    deferred.resize(120, 30);
    deferred.start();

    assert.deepEqual([ended, await deferred.endAsync(), starter.sizes, deferred.pid, exits], [true, true, [], null, [{ exitCode: undefined }]]);
  });

  it("ends a shell that was starting as it ended, once it has started", async () => {
    const starter: Starter = new Starter();
    starter.held = Promise.withResolvers<IPtyProcess>();
    const deferred: DeferredPtyProcess = starter.create();
    const exits: IPtyExitEvent[] = starter.exits;

    deferred.start();
    const ending: Promise<boolean> = deferred.endAsync();
    starter.held.resolve(starter.process);

    assert.deepEqual([await ending, starter.process.ends, exits], [true, 1, [{ exitCode: 0, signal: 1 }]]);
  });

  it("exits with no code, once, when its shell can't start", async () => {
    const starter: Starter = new Starter();
    starter.failure = new Error("spawn failed");
    const deferred: DeferredPtyProcess = starter.create();
    const exits: IPtyExitEvent[] = starter.exits;
    const exited: Promise<void> = new Promise<void>(resolve => deferred.onExit(() => resolve()));

    deferred.start();
    await exited;

    assert.deepEqual([await deferred.endAsync(), deferred.pid, exits, starter.failures], [true, null, [{ exitCode: undefined }], [starter.failure]]);
  });
});
