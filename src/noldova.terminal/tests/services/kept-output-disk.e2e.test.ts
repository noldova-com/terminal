/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "vitest";

import { CommandRunner } from "../../src/services/command-runner.ts";
import { FolderAccess } from "../../src/services/folder-access.ts";
import type { KeptOutput } from "../../src/services/kept-output.ts";
import { KeptOutputFolder } from "../../src/services/kept-output-folder.ts";
import { PrivateFolder } from "../fixtures/private-folder.fixture.ts";
import { RuntimePartContexts } from "../fixtures/runtime-part-contexts.fixture.ts";

const LINES: string = "{\"line\":{\"text\":\"a line above\"}}\n";
const SCREEN: string = "{\"line\":{\"text\":\"a line on the screen\"}}\n";

/** Another program that has files open and lets others read and write them, but not remove them, as many programs on Windows do. */
class OpenFiles {
  private readonly program: ChildProcessWithoutNullStreams;

  private constructor(program: ChildProcessWithoutNullStreams) {
    this.program = program;
  }

  public static async holdAsync(files: readonly string[]): Promise<OpenFiles> {
    const script: string = "$held = $env:HELD_FILES.Split('|') | ForEach-Object { [IO.File]::Open($_, 'Open', 'Read', 'ReadWrite') }; [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine()";
    const program: ChildProcessWithoutNullStreams = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, HELD_FILES: files.join("|") } });
    const [answer] = await Promise.race([once(program.stdout, "data"), once(program, "exit").then(() => ["ended"])]) as readonly unknown[];
    assert.match(String(answer), /held/u);
    return new OpenFiles(program);
  }

  public async releaseAsync(): Promise<void> {
    const ended: Promise<unknown> = once(this.program, "exit");
    this.program.stdin.end("\n");
    await ended;
  }
}

describe("The kept output on a real disk", () => {
  let root: string;
  let folder: string;
  let logged: string[];
  const contexts: RuntimePartContexts = new RuntimePartContexts();

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "kept-disk-"));
    folder = path.join(root, "output");
    logged = [];
  });

  afterEach(async () => {
    await contexts.endAsync();
    await rm(root, { recursive: true, force: true });
  });

  async function openAsync(): Promise<{ readonly outputs: KeptOutputFolder; readonly output: KeptOutput }> {
    const runner: CommandRunner = new CommandRunner(contexts.create());
    const outputs: KeptOutputFolder = new KeptOutputFolder(folder, FolderAccess.create(process.platform, runner, process.env), runner, process.platform, () => true, t => logged.push(t));
    await outputs.startAsync();
    const opened = await outputs.openAsync("s1");
    assert.ok(opened);
    return { outputs, output: opened.output };
  }

  function write(output: KeptOutput): void {
    output.append(LINES);
    output.save({ isClosed: false, isRunning: false, running: null }, SCREEN);
  }

  async function pathsAsync(): Promise<readonly string[]> {
    return (await readdir(folder)).filter(t => t !== ".ignore").sort().map(t => path.join(folder, t));
  }

  async function textAsync(): Promise<string> {
    return (await Promise.all((await pathsAsync()).map(t => readFile(t, "utf8")))).join("");
  }

  it("lets only this user read the folder and each file in it", async () => {
    const { output } = await openAsync();
    write(output);

    const files: readonly string[] = await pathsAsync();
    assert.equal(files.length, 2);
    PrivateFolder.assertPrivate(folder, ...files);
    assert.deepEqual(logged, []);
  });

  it.runIf(process.platform === "win32").each(["cleared", "closed", "turned off"])("leaves no text on the disk at once when a tab is %s while another program has its files open, and no file once the app starts again", async way => {
    const { outputs, output } = await openAsync();
    write(output);
    const held: OpenFiles = await OpenFiles.holdAsync(await pathsAsync());

    if (way === "cleared")
      output.clear();
    else if (way === "closed")
      outputs.remove("s1");
    else
      outputs.removeAll();
    const left: string = await textAsync();
    await held.releaseAsync();
    output.close();
    const next = await openAsync();
    next.outputs.remove("s1");
    next.outputs.keepOnly([]);

    assert.equal(left, "");
    assert.deepEqual(await pathsAsync(), []);
  });

  it.runIf(process.platform === "win32")("keeps the new screen once the other program lets go of the old one", async () => {
    const { output } = await openAsync();
    write(output);
    const held: OpenFiles = await OpenFiles.holdAsync(await pathsAsync());
    output.save({ isClosed: false, isRunning: false, running: null }, SCREEN.repeat(2));
    await held.releaseAsync();

    output.save({ isClosed: false, isRunning: false, running: null }, SCREEN.repeat(2));

    assert.equal((await textAsync()).split("a line on the screen").length, 3);
    assert.deepEqual((await pathsAsync()).filter(t => t.endsWith(".new")), []);
  });
});
