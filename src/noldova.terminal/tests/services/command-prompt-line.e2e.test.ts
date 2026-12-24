/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

import { WindowsDriveReader } from "@noldova/desktop.runtime";
import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { Resources as ProtocolResources, type TerminalInputMark, TerminalShellKind, TerminalSize, WindowsPty } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it, vi } from "vitest";

import type { IPtyProcess } from "../../src/interfaces/i-pty-process.ts";
import { Shell } from "../../src/models/shell.ts";
import { Resources } from "../../src/resources.ts";
import { CompletionSource } from "../../src/services/completion-source.ts";
import { ContextPtySpawner } from "../../src/services/context-pty-spawner.ts";
import { FileSystemReader } from "../../src/services/file-system.reader.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakeCommandRunner } from "../fixtures/fake-command-runner.fixture.ts";
import { SessionRecorder } from "../fixtures/session-recorder.fixture.ts";
import { SupervisedTerminals } from "../fixtures/supervised-terminals.fixture.ts";

const WAIT_MS: number = 10_000;
const CMD: string = path.win32.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe");
const SHELL: Shell = new Shell("cmd", "Command Prompt", TerminalShellKind.CommandPrompt, CMD, [], false);

class RealPrompt {
  private readonly recorder: SessionRecorder = new SessionRecorder();
  private readonly source: CompletionSource = new CompletionSource(new FileSystemReader(), new FakeCommandRunner(), process.platform, homedir(), new FakeModuleLog(),
    WindowsDriveReader.create());
  private readonly session: TerminalSession;

  private constructor(pty: IPtyProcess) {
    this.session = new TerminalSession("s1", Resources.cmdId, new TerminalSize(200, 30), pty, null, new WindowsPty(26_100), null, ProtocolResources.defaultStoredLimit,
      this.recorder, Resources.maximumAgentTextLength, TerminalShellKind.CommandPrompt, true);
  }

  public static async openAsync(terminals: SupervisedTerminals, folder: string): Promise<RealPrompt> {
    const environment: Record<string, string> = Object.fromEntries(Object.entries(process.env)
      .flatMap(([name, value]) => Object.isUndefined(value) || name.toUpperCase() === "PROMPT" ? [] : [[name, value]]));
    const prompt: RealPrompt = new RealPrompt(await new ContextPtySpawner(terminals.context).spawnAsync(CMD, [], folder, 200, 30, environment, false));
    await prompt.waitForAsync(`${folder}>`);
    return prompt;
  }

  public get lines(): readonly string[] {
    return this.recorder.lines;
  }

  public get columns(): readonly number[] {
    return this.recorder.outputs.flatMap(t => t.inputs).flatMap((t: TerminalInputMark) => Object.isNull(t.start) ? [] : [t.start.column]);
  }

  public async typeAsync(text: string): Promise<void> {
    for (const keys of [text.slice(0, 1), text.slice(1)].filter(t => t.length > 0)) {
      const before: number = this.session.text.endOffset;
      this.session.write(keys, true, true);
      await vi.waitFor(() => assert.ok(this.session.text.endOffset > before, `No echo of ${keys}: ${this.recorder.text.slice(-200)}`), { timeout: WAIT_MS });
    }
  }

  public async runAsync(line: string, answer: string): Promise<void> {
    await this.typeAsync(line);
    const from: number = this.recorder.text.length;
    this.session.write("\r", true, true);
    await vi.waitFor(() => assert.ok(this.recorder.text.slice(from).includes(answer), `No ${answer} after ${line}: ${this.recorder.text.slice(from)}`), { timeout: WAIT_MS });
  }

  public async completeAsync(line: string): Promise<readonly string[] | null> {
    const folder: string | null = await this.session.readCommandPromptFolderAsync();
    return Object.isNull(folder) ? null : (await this.source.completeAsync("s1", SHELL, line, line.length, folder, { PATH: path.win32.dirname(CMD), PATHEXT: ".EXE" }, null, null))
      .items.map(t => t.text);
  }

  public async waitForLinesAsync(expected: readonly string[]): Promise<void> {
    await vi.waitFor(() => assert.deepEqual(this.lines, expected), { timeout: WAIT_MS });
  }

  public async endAsync(): Promise<void> {
    await this.session.endAsync();
    await this.session.disposeAsync();
  }

  private async waitForAsync(text: string): Promise<void> {
    await vi.waitFor(() => assert.ok(this.recorder.text.includes(text), this.recorder.text), { timeout: WAIT_MS });
  }
}

describe.skipIf(process.platform !== "win32")("a real Command Prompt", () => {
  let folder: string = String.empty;
  let terminals: SupervisedTerminals;
  let prompt: RealPrompt | undefined;

  beforeEach(async () => {
    folder = await realpath(await mkdtemp(path.join(tmpdir(), "terminal-command-prompt-")));
    terminals = await SupervisedTerminals.createAsync();
  });

  afterEach(async () => {
    await prompt?.endAsync();
    prompt = undefined;
    await terminals.endAsync();
    await rm(folder, { recursive: true, force: true });
  });

  it("finds its line after a change of folder and in a nested Command Prompt, and records each line entered there", async () => {
    const inner: string = path.join(folder, "my & 日本 100%");
    await mkdir(inner);
    prompt = await RealPrompt.openAsync(terminals, folder);

    await prompt.runAsync(`cd "${path.basename(inner)}"`, `${inner}>`);
    await prompt.runAsync("cmd /k", `${inner}>`);
    await prompt.runAsync("cd ..", `${folder}>`);
    await prompt.runAsync("ver", `${folder}>`);

    await prompt.waitForLinesAsync([`cd "${path.basename(inner)}"`, "cmd /k", "cd ..", "ver"]);
    assert.deepEqual([prompt.columns[0], prompt.columns[2], prompt.columns[3]], [folder.length + 1, prompt.columns[1], folder.length + 1]);
  });

  it("knows no line with a prompt of the person's own, or for a prompt a running program printed", async () => {
    await writeFile(path.join(folder, "ask.cjs"), "process.stdout.write(process.cwd() + \">\"); process.stdin.once(\"data\", () => process.exit());");
    prompt = await RealPrompt.openAsync(terminals, folder);
    await prompt.runAsync("ver", `${folder}>`);
    await prompt.runAsync(`"${process.execPath}" ask.cjs`, `${folder}>`);
    const known: number = prompt.columns.length;
    await prompt.runAsync("secret", `${folder}>`);
    await prompt.runAsync("prompt $$ ", "$ ");
    await prompt.runAsync("ver", "$ ");

    assert.equal(known, 2);
    assert.equal(prompt.lines.includes("secret"), false);
    assert.deepEqual([prompt.lines.at(0), prompt.lines.at(-1), prompt.columns.length], ["ver", "prompt $$", 3]);
  });

  it("takes a batch file's question that reads as the prompt for one, since Command Prompt itself asks it, and any other question for none", async () => {
    await writeFile(path.join(folder, "ask.cmd"), "@set /p \"answer=%CD%>\"\r\n@set /p \"other=Name: \"\r\n");
    prompt = await RealPrompt.openAsync(terminals, folder);

    await prompt.runAsync("ask", `${folder}>`);
    await prompt.runAsync("first", "Name: ");
    await prompt.runAsync("second", `${folder}>`);
    await prompt.runAsync("ver", `${folder}>`);

    await prompt.waitForLinesAsync(["ask", "first", "ver"]);
  });

  it("lists the folder's files for Tab, never following a link to a drive that isn't this computer's, and leaves Tab alone while a program runs", async () => {
    await writeFile(path.join(folder, "a & b.txt"), "a");
    await writeFile(path.join(folder, "a 100%.txt"), "a");
    await mkdir(path.join(folder, "a sub"));
    await symlink(path.join(folder, "a sub"), path.join(folder, "a near"), "junction");
    await symlink("B:\\gone", path.join(folder, "a gone"), "junction");
    prompt = await RealPrompt.openAsync(terminals, folder);

    const listed: readonly string[] | null = await prompt.completeAsync("type a");
    const programs: readonly string[] | null = await prompt.completeAsync("whoam");
    await prompt.runAsync(`"${process.execPath}" -e "console.log(6*7); process.stdin.once('data', () => process.exit())"`, "42");

    assert.deepEqual([listed, programs, await prompt.completeAsync("type a")],
      [["\"a & b.txt\"", "\"a gone", "\"a near\\", "\"a sub\\"], ["whoami"], null]);
    await prompt.runAsync("x", `${folder}>`);
  });

  it("lists a link to a share by its name, and nothing inside it, without waiting for its server", async context => {
    try {
      await symlink("\\\\192.0.2.1\\share", path.join(folder, "far"), "dir");
    }
    catch (error: unknown) {
      if (error instanceof Error && "code" in error && error.code === "EPERM")
        context.skip("Windows lets this account make no symbolic link.");
      throw error;
    }
    prompt = await RealPrompt.openAsync(terminals, folder);

    assert.deepEqual([await prompt.completeAsync("type f"), await prompt.completeAsync("type far\\")], [["far"], []]);
  });
});
