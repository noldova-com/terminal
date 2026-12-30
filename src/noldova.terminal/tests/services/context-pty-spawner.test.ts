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

import { AttachedPseudoTerminal, LastingPseudoTerminalRecord, PseudoTerminal, PseudoTerminalNotFoundException, type PseudoTerminalRequest } from "@noldova/desktop.runtime";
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
    context.answer("listLastingPseudoTerminalsAsync", () => Promise.resolve([new LastingPseudoTerminalRecord("s1", "/bin/bash", 7, new Date(), 132, 40, null)]));
    const output: string[] = [];

    const attached: AttachedPty | null = await new ContextPtySpawner(context).attachAsync("s1");
    assert.ok(!Object.isNull(attached));
    handle.emitData("next");
    attached.process.onData(t => output.push(t));
    await new Promise<void>(resolve => queueMicrotask(resolve));

    assert.deepEqual([output, attached.isTruncated, attached.size?.columns, attached.size?.rows], [["kept s1", "next"], true, 132, 40]);
  });

  it("attaches a lasting shell the runtime no longer lists with no kept size", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    context.answer("attachPseudoTerminalAsync", () => Promise.resolve(new AttachedPseudoTerminal(SpawnedProcess.terminalOf(new FakePtyHandle()), "", false)));
    context.answer("listLastingPseudoTerminalsAsync", () => Promise.resolve([new LastingPseudoTerminalRecord("other", "/bin/bash", 7, new Date(), 132, 40, null)]));

    const attached: AttachedPty | null = await new ContextPtySpawner(context).attachAsync("s1");

    assert.equal(attached?.size, null);
  });

  it("attaches no shell the runtime doesn't keep, and passes on any other failure", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    context.answer("attachPseudoTerminalAsync", t => Promise.reject(t === "gone" ? new PseudoTerminalNotFoundException(t) : new Error("The terminal host is not running.")));
    context.answer("listLastingPseudoTerminalsAsync", () => Promise.resolve([]));
    const spawner: ContextPtySpawner = new ContextPtySpawner(context);

    assert.equal(await spawner.attachAsync("gone"), null);
    await assert.rejects(spawner.attachAsync("s1"), /The terminal host is not running/u);
  });

  it("lists the keys of the lasting shells, and forgets one, one already gone without a failure, and passes on any other failure", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    const forgotten: string[] = [];
    context.answer("listLastingPseudoTerminalsAsync", () => Promise.resolve(["s1", "s2"].map(t => new LastingPseudoTerminalRecord(t, "/bin/bash", 7, new Date(), 80, 24, null))));
    context.answer("forgetPseudoTerminalAsync", t => {
      forgotten.push(t);
      return t === "s1" ? Promise.resolve() : Promise.reject(t === "gone" ? new PseudoTerminalNotFoundException(t) : new Error("The terminal host is not running."));
    });
    const spawner: ContextPtySpawner = new ContextPtySpawner(context);

    assert.deepEqual(await spawner.listLastingKeysAsync(), ["s1", "s2"]);
    await spawner.forgetAsync("s1");
    await spawner.forgetAsync("gone");
    await assert.rejects(spawner.forgetAsync("s2"), /The terminal host is not running/u);
    assert.deepEqual(forgotten, ["s1", "gone", "s2"]);
  });
});
