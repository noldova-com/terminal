/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { tmpdir } from "node:os";

import {
  AttachedPseudoTerminal, LastingPseudoTerminalHost, LastingPseudoTerminalRecord, LastingPseudoTerminals, PseudoTerminal, PseudoTerminalExit, PseudoTerminalHostChangedException,
  PseudoTerminalNotFoundException, type PseudoTerminalRequest
} from "@noldova/desktop.runtime";
import { afterEach, beforeEach, describe, it } from "vitest";

import type { IPtyProcess } from "../../src/interfaces/i-pty-process.ts";
import type { AttachedPty } from "../../src/models/attached-pty.ts";
import { ContextPtySpawner } from "../../src/services/context-pty-spawner.ts";
import { FakePtyHandle } from "../fixtures/fake-pty-handle.fixture.ts";
import { FakeRuntimePartContext } from "../fixtures/fake-runtime-part-context.fixture.ts";
import { SupervisedTerminals } from "../fixtures/supervised-terminals.fixture.ts";

const CURSOR_QUERY: string = "\u001b[6n";
const CMD: string = "C:\\Windows\\System32\\cmd.exe";

class SpawnedProcess {
  public static runToExitAsync(process: IPtyProcess): Promise<string> {
    return new Promise<string>(resolve => {
      let output: string = String.empty;
      process.onData(t => output += t);
      process.onExit(() => resolve(output));
    });
  }

  public static terminalOf(handle: FakePtyHandle): PseudoTerminal {
    return new PseudoTerminal(handle, "/bin/bash", new Date(), () => Promise.resolve(true));
  }

  public static readEnvironment(): Record<string, string> {
    return Object.fromEntries(Object.entries(process.env).filter((t): t is [string, string] => !Object.isUndefined(t[1])));
  }
}

describe("ContextPtySpawner", () => {
  let terminals: SupervisedTerminals;

  beforeEach(async () => {
    terminals = await SupervisedTerminals.createAsync();
  });

  afterEach(async () => {
    await terminals.endAsync();
  });

  it("runs a program in a pseudo-terminal in a folder, with its environment, at a size", async () => {
    const spawner: ContextPtySpawner = new ContextPtySpawner(terminals.context);
    const environment: Record<string, string> = { ...SpawnedProcess.readEnvironment(), NOLDOVA_TERMINAL_PROBE: "probe-value", NOLDOVA_TERMINAL_FOLDER: tmpdir() };
    const script: string = "const fs = require('node:fs'); const isInFolder = fs.realpathSync.native(process.cwd()) === fs.realpathSync.native(process.env.NOLDOVA_TERMINAL_FOLDER);" +
      " process.stdout.write(`${process.stdout.columns}x${process.stdout.rows} ${process.env.NOLDOVA_TERMINAL_PROBE} ${isInFolder ? 'in-folder' : 'elsewhere'}`)";

    for (const columns of [91, 92]) {
      const pty: IPtyProcess = await spawner.spawnAsync(process.execPath, ["-e", script], tmpdir(), columns, 17, environment, false);
      const result: string = await SpawnedProcess.runToExitAsync(pty);
      assert.equal(await pty.endAsync(), true);

      assert.match(result, new RegExp(`${columns}x17 probe-value in-folder`, "u"));
      assert.ok(!result.includes(CURSOR_QUERY), "The pseudo console asked where the cursor is.");
    }
  });

  it("starts a program the runtime records for the module, and ends it through the runtime", async () => {
    const pty: IPtyProcess = await new ContextPtySpawner(terminals.context)
      .spawnAsync(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], tmpdir(), 80, 24, SpawnedProcess.readEnvironment(), false);
    const exited: Promise<string> = SpawnedProcess.runToExitAsync(pty);

    assert.deepEqual(terminals.processes.programs.map(t => [t.moduleId, t.processId]), [[SupervisedTerminals.moduleId, pty.pid]]);
    assert.equal(await pty.endAsync(), true);
    await exited;
    assert.deepEqual(terminals.processes.programs, []);
  });

  it("passes Command Prompt a command line as it is, with its quotes", async context => {
    context.skip(process.platform !== "win32", "Only Windows has Command Prompt, and only a Windows pseudo-terminal takes a command line as it is.");
    const pty: IPtyProcess = await new ContextPtySpawner(terminals.context)
      .spawnAsync(CMD, "/d /s /c \"echo \"a b\" & echo \"one&two\" & exit 3\"", tmpdir(), 80, 24, SpawnedProcess.readEnvironment(), false);
    let code: number | undefined;
    pty.onExit(t => code = t.exitCode);

    const result: string = await SpawnedProcess.runToExitAsync(pty);
    assert.equal(await pty.endAsync(), true);

    assert.match(result, /"a b"/u);
    assert.match(result, /"one&two"/u);
    assert.ok(!result.includes("\\\""), `Command Prompt was given escaped quotes: ${JSON.stringify(result)}`);
    assert.equal(code, 3);
  });

  it("refuses a command line given as it is, which only Windows takes", async context => {
    context.skip(process.platform === "win32", "Windows takes a command line as it is; the Command Prompt test covers it there.");
    const spawning: Promise<IPtyProcess> = new ContextPtySpawner(terminals.context)
      .spawnAsync(process.execPath, "-e \"process.exit(0)\"", tmpdir(), 80, 24, SpawnedProcess.readEnvironment(), false);

    await assert.rejects(spawning, /was given a command line to pass as it is, which a pseudo-terminal takes only on Windows/u);
    assert.deepEqual(terminals.processes.programs, []);
  });

  it("starts a program below what the terminal shows when it inherits the cursor", async () => {
    const pty: IPtyProcess = await new ContextPtySpawner(terminals.context)
      .spawnAsync(process.execPath, ["-e", "process.stdout.write('below')"], tmpdir(), 80, 24, SpawnedProcess.readEnvironment(), true);
    let isAsked: boolean = false;
    pty.onData(t => {
      if (!isAsked && t.includes(CURSOR_QUERY)) {
        isAsked = true;
        pty.write("\u001b[5;1R");
      }
    });

    const result: string = await SpawnedProcess.runToExitAsync(pty);
    assert.equal(await pty.endAsync(), true);

    assert.match(result, /below/u);
    assert.equal(isAsked, process.platform === "win32");
  });
});

describe("ContextPtySpawner with lasting terminals", () => {
  const listOf = (host: string, key: string): LastingPseudoTerminals =>
    new LastingPseudoTerminals(new LastingPseudoTerminalHost(host, 1), [new LastingPseudoTerminalRecord(key, "/bin/bash", 7, new Date(), 132, 40, null)], false);

  it("starts a shell as a lasting one under its key, with the node-pty the module loads, and an ordinary one without a key", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    const requests: PseudoTerminalRequest[] = [];
    context.answer("startPseudoTerminalAsync", t => {
      requests.push(t);
      return Promise.resolve(SpawnedProcess.terminalOf(new FakePtyHandle()));
    });
    const spawner: ContextPtySpawner = new ContextPtySpawner(context);

    await spawner.spawnAsync("/bin/bash", ["-i"], "/work", 80, 24, {}, false, "s1");
    await spawner.spawnAsync("/bin/bash", ["-i"], "/work", 80, 24, {}, false);

    assert.deepEqual(requests.map(t => t.lasting?.key ?? null), ["s1", null]);
    assert.match(requests[0]?.lasting?.libraryUrl ?? "", /^file:.*node-pty/u);
  });

  it("attaches a lasting shell with what it kept on its screen ahead of what it prints next, and says when that was cut short", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    const handle: FakePtyHandle = new FakePtyHandle();
    context.answer("attachPseudoTerminalAsync", t => Promise.resolve(new AttachedPseudoTerminal(SpawnedProcess.terminalOf(handle), `kept ${t}`, true)));
    context.answer("readLastingPseudoTerminalsAsync", () => Promise.resolve(listOf("h1", "s1")));
    const output: string[] = [];

    const attached: AttachedPty | null = await new ContextPtySpawner(context).attachAsync("s1", "h1");
    assert.ok(!Object.isNull(attached));
    handle.emitData("next");
    attached.process.onData(t => output.push(t));
    await new Promise<void>(resolve => queueMicrotask(resolve));

    assert.deepEqual([output, attached.isTruncated, attached.size?.columns, attached.size?.rows], [["kept s1", "next"], true, 132, 40]);
  });

  it("throws away what it's told to of a replay before anything reads it", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    context.answer("attachPseudoTerminalAsync", () => Promise.resolve(new AttachedPseudoTerminal(SpawnedProcess.terminalOf(new FakePtyHandle()), "secret next", true)));
    context.answer("readLastingPseudoTerminalsAsync", () => Promise.resolve(listOf("h1", "s1")));
    const output: string[] = [];

    const attached: AttachedPty | null = await new ContextPtySpawner(context).attachAsync("s1", "h1", (replay, isTruncated) => replay === "secret next" && isTruncated ? 7 : 0);
    attached?.process.onData(t => output.push(t));
    await new Promise<void>(resolve => queueMicrotask(resolve));

    assert.deepEqual([output, attached?.replay, attached?.replayLength, attached?.discarded], [["next"], "next", 4, "secret "]);
  });

  it("lists the lasting shells with what runs in them and whether others may run", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    context.answer("readLastingPseudoTerminalsAsync", () => Promise.resolve(new LastingPseudoTerminals(new LastingPseudoTerminalHost("h1", 1), [
      new LastingPseudoTerminalRecord("s1", "/bin/bash", 7, new Date(), 132, 40, null),
      new LastingPseudoTerminalRecord("s2", "/bin/zsh", 8, new Date(), 132, 40, new PseudoTerminalExit(0, null))], true)));

    assert.deepEqual(await new ContextPtySpawner(context).listLastingAsync(),
      { hostId: "h1", shells: [{ key: "s1", program: "/bin/bash", hasExited: false }, { key: "s2", program: "/bin/zsh", hasExited: true }], mayOthersRun: true });
    context.answer("readLastingPseudoTerminalsAsync", () => Promise.resolve(new LastingPseudoTerminals(null, [], false)));
    assert.deepEqual(await new ContextPtySpawner(context).listLastingAsync(), { hostId: null, shells: [], mayOthersRun: false });
  });

  it("attaches and forgets a shell only in the terminal host that is meant, says nothing of it when another one answers, and passes on any other failure", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    const calls: string[] = [];
    let host: LastingPseudoTerminals = listOf("h1", "other");
    const answerAsync = (key: string, hostId?: string | null): Promise<never> => {
      calls.push(`${key} in ${hostId}`);
      return Promise.reject(key === "gone" ? new PseudoTerminalNotFoundException(key) : new Error("no answer"));
    };
    context.answer("readLastingPseudoTerminalsAsync", () => Promise.resolve(host));
    context.answer("attachPseudoTerminalAsync", answerAsync);
    context.answer("forgetPseudoTerminalAsync", answerAsync);
    const spawner: ContextPtySpawner = new ContextPtySpawner(context);

    assert.equal(await spawner.attachAsync("s1", "h1"), null);
    assert.equal(await spawner.forgetAsync("s1", "h1"), true);
    host = listOf("h1", "gone");
    assert.equal(await spawner.attachAsync("gone", "h1"), null);
    assert.equal(await spawner.forgetAsync("gone", "h1"), true);
    assert.deepEqual(calls.splice(0), ["gone in h1", "gone in h1"]);

    // The other one can have a shell of that name or none: both say nothing.
    for (const other of [listOf("h2", "s1"), listOf("h2", "other"), new LastingPseudoTerminals(null, [], false)]) {
      host = other;
      await assert.rejects(spawner.attachAsync("s1", "h1"), PseudoTerminalHostChangedException);
      await assert.rejects(spawner.forgetAsync("s1", "h1"), PseudoTerminalHostChangedException);
      await assert.rejects(spawner.forgetAsync("s1", "h1", true), PseudoTerminalHostChangedException);
    }
    assert.deepEqual(calls.splice(0), []);
    // Whoever means no certain host asks the one there is.
    assert.equal(await spawner.forgetAsync("s1", null), true);
    host = listOf("h1", "s1");
    await assert.rejects(spawner.attachAsync("s1", "h1"), /no answer/u);
    await assert.rejects(spawner.forgetAsync("s1", null), /no answer/u);
    assert.deepEqual(calls.splice(0), ["s1 in h1", "s1 in h1"]);

    assert.equal(await spawner.forgetAsync("s1", "h1", true), false);
    host = new LastingPseudoTerminals(new LastingPseudoTerminalHost("h1", 1), [new LastingPseudoTerminalRecord("s1", "/bin/bash", 7, new Date(), 132, 40, new PseudoTerminalExit(0, null))], false);
    assert.equal(await spawner.attachAsync("s1", "h1", () => 0, true), null);
    // It can end between the list and the attaching, which Desktop tells at once.
    host = listOf("h1", "s1");
    const { terminal }: AttachedPseudoTerminal = new AttachedPseudoTerminal(SpawnedProcess.terminalOf(new FakePtyHandle()), "", false);
    Object.defineProperty(terminal, "hasExited", { value: true });
    context.answer("attachPseudoTerminalAsync", () => Promise.resolve(new AttachedPseudoTerminal(terminal, "", false)));
    assert.equal(await spawner.attachAsync("s1", "h1", () => 0, true), null);
    assert.ok(!Object.isNull(await spawner.attachAsync("s1", "h1")));
    assert.deepEqual(calls, []);
  });
});
