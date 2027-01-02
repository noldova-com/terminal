/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { constants } from "node:os";

import { ForegroundProcess, PseudoTerminal, PseudoTerminalStopOutcome } from "@noldova/desktop.runtime";
import { describe, it, vi } from "vitest";

import type { IDisposable } from "../../src/interfaces/i-disposable.ts";
import type { IPtyExitEvent } from "../../src/interfaces/i-pty-exit-event.ts";
import { ContextPtyProcess } from "../../src/services/context-pty-process.ts";
import { FakePtyHandle } from "../fixtures/fake-pty-handle.fixture.ts";

function create(handle: FakePtyHandle, stops: PseudoTerminal[] = [], hasEnded: boolean = true): ContextPtyProcess {
  return new ContextPtyProcess(new PseudoTerminal(handle, "/bin/bash", new Date(), t => {
    stops.push(t);
    return Promise.resolve(hasEnded);
  }));
}

function waitForExitAsync(process: ContextPtyProcess): Promise<IPtyExitEvent> {
  return new Promise<IPtyExitEvent>(resolve => process.onExit(resolve));
}

class ForegroundTerminal extends PseudoTerminal {
  public foreground: ForegroundProcess | null = null;

  public override readForegroundProcessAsync(): Promise<ForegroundProcess | null> {
    return Promise.resolve(this.foreground);
  }

  public override readCommandPromptFolderAsync(): Promise<string | null> {
    return Promise.resolve("C:\\work");
  }
}

class ExitCase {
  public readonly exitCode: number | undefined;
  public readonly signal: number | undefined;
  public readonly expected: IPtyExitEvent;

  public constructor(exitCode: number | undefined, signal: number | undefined, expected: IPtyExitEvent) {
    this.exitCode = exitCode;
    this.signal = signal;
    this.expected = expected;
  }
}

describe("ContextPtyProcess", () => {
  it("hands on the program's id, output, input, size and flow", () => {
    const handle: FakePtyHandle = new FakePtyHandle(4_343);
    const process: ContextPtyProcess = create(handle);
    const output: string[] = [];
    const subscription: IDisposable = process.onData(t => output.push(t));

    handle.emitData("first");
    process.write("ls\r");
    process.resize(120, 30);
    process.pause();
    process.resume();
    subscription.dispose();
    handle.emitData("after");

    assert.deepEqual([process.pid, output, handle.writes, handle.sizes, handle.pauses, handle.resumes], [4_343, ["first"], ["ls\r"], ["120x30"], 1, 1]);
  });

  it("hands on the foreground process that the runtime reads for the terminal", async () => {
    const terminal: ForegroundTerminal = new ForegroundTerminal(new FakePtyHandle(4_343), "/bin/bash", new Date(), () => Promise.resolve(true));
    const process: ContextPtyProcess = new ContextPtyProcess(terminal);

    const foreground: ForegroundProcess = new ForegroundProcess(5_000, "/usr/bin/make", "make", "/bin/bash", "bash");
    const none: ForegroundProcess | null = await process.readForegroundProcessAsync();
    assert.equal(await process.readCommandPromptFolderAsync(), "C:\\work");
    terminal.foreground = foreground;

    assert.deepEqual([none, await process.readForegroundProcessAsync()], [null, foreground]);
  });

  it("hands on the output that came before its listener once the listener has registered, before the output that follows", async () => {
    const handle: FakePtyHandle = new FakePtyHandle();
    const process: ContextPtyProcess = create(handle);
    const output: string[] = [];
    let isRegistered: boolean = false;
    handle.emitData("first");
    handle.emitData("second");

    process.onData(t => output.push(`${t}:${isRegistered}`));
    isRegistered = true;
    handle.emitData("third");
    const held: string[] = [...output];
    await new Promise<void>(resolve => queueMicrotask(resolve));
    handle.emitData("fourth");

    assert.deepEqual([held, output], [[], ["first:true", "second:true", "third:true", "fourth:true"]]);
  });

  it("hands on the rest of the output that came before it, and the output that follows, when its listener throws on a part of it, throwing each failure again", () => {
    const handle: FakePtyHandle = new FakePtyHandle();
    const process: ContextPtyProcess = create(handle);
    const output: string[] = [];
    const failures: string[] = [];
    const tasks: (() => void)[] = [];
    handle.emitData("first");
    handle.emitData("second");
    handle.emitData("third");

    vi.stubGlobal("queueMicrotask", (task: () => void) => tasks.push(task));
    try {
      process.onData(t => {
        if (t === "first" || t === "third")
          throw new Error(`The listener failed on ${t}.`);
        output.push(t);
      });
      for (let task: (() => void) | undefined = tasks.shift(); !Object.isUndefined(task); task = tasks.shift())
        try {
          task();
        }
        catch (error: unknown) {
          failures.push(String(error));
        }
    }
    finally {
      vi.unstubAllGlobals();
    }
    handle.emitData("after");

    assert.deepEqual([failures, output], [["Error: The listener failed on first.", "Error: The listener failed on third."], ["second", "after"]]);
  });

  it("hands on the output that follows when its listener throws on the output that came before it", () => {
    const handle: FakePtyHandle = new FakePtyHandle();
    const process: ContextPtyProcess = create(handle);
    const output: string[] = [];
    const tasks: (() => void)[] = [];
    handle.emitData("first");

    vi.stubGlobal("queueMicrotask", (task: () => void) => tasks.push(task));
    try {
      process.onData(t => {
        if (t === "first")
          throw new Error("The listener failed.");
        output.push(t);
      });
      tasks.shift()?.();
      assert.throws(() => tasks.shift()?.(), /The listener failed/u);
    }
    finally {
      vi.unstubAllGlobals();
    }
    handle.emitData("after");

    assert.deepEqual([tasks.length, output], [0, ["after"]]);
  });

  it("hands no output that came before its listener to a listener disposed before it would reach it", async () => {
    const handle: FakePtyHandle = new FakePtyHandle();
    const process: ContextPtyProcess = create(handle);
    const output: string[] = [];
    handle.emitData("first");

    process.onData(t => output.push(t)).dispose();
    await new Promise<void>(resolve => queueMicrotask(resolve));
    handle.emitData("after");

    assert.deepEqual(output, []);
  });

  it("reports an exit code, a signal by its number, and an exit without either", async () => {
    const cases: readonly ExitCase[] = [
      new ExitCase(3, undefined, { exitCode: 3 }),
      new ExitCase(0, constants.signals.SIGHUP, { exitCode: undefined, signal: constants.signals.SIGHUP }),
      new ExitCase(undefined, undefined, { exitCode: undefined })];
    for (const { exitCode, signal, expected } of cases) {
      const handle: FakePtyHandle = new FakePtyHandle();
      const process: ContextPtyProcess = create(handle);
      const exited: Promise<IPtyExitEvent> = waitForExitAsync(process);

      handle.exit(exitCode, signal);

      assert.deepEqual(await exited, expected);
    }
  });

  it("calls no exit listener that was disposed", async () => {
    const handle: FakePtyHandle = new FakePtyHandle();
    const process: ContextPtyProcess = create(handle);
    const calls: IPtyExitEvent[] = [];
    process.onExit(t => calls.push(t)).dispose();
    const exited: Promise<IPtyExitEvent> = waitForExitAsync(process);

    handle.exit(0);

    assert.deepEqual([await exited, calls], [{ exitCode: 0 }, []]);
  });

  it("ends the program through the runtime's stop, once, with whether everything ended in its grace", async () => {
    const stops: PseudoTerminal[] = [];
    const process: ContextPtyProcess = create(new FakePtyHandle(), stops, false);

    assert.deepEqual([await process.endAsync(), await process.endAsync(), stops.length], [false, false, 1]);
  });

  it("lives on without the app only with a key", () => {
    const create = (key: string | null): ContextPtyProcess => new ContextPtyProcess(new PseudoTerminal(new FakePtyHandle(), "/bin/bash", new Date(), () => Promise.resolve(true), undefined, undefined, key));

    assert.deepEqual([create(null).isLasting, create("s1").isLasting], [false, true]);
  });

  for (const outcome of [PseudoTerminalStopOutcome.Ended, PseudoTerminalStopOutcome.Forced, PseudoTerminalStopOutcome.MayStillRun])
    it(`tells a forced end only once the stop has ended and its outcome is Forced, here ${outcome}`, async () => {
      const process: ContextPtyProcess = new ContextPtyProcess(new PseudoTerminal(new FakePtyHandle(), "/bin/bash", new Date(),
        () => Promise.resolve(outcome === PseudoTerminalStopOutcome.Ended), undefined, undefined, undefined, undefined, undefined, () => outcome));

      const before: boolean = process.isEndForced;
      await process.endAsync();

      assert.deepEqual([before, process.isEndForced], [false, outcome === PseudoTerminalStopOutcome.Forced]);
    });
});
