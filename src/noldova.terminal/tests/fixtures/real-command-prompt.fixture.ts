/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { homedir } from "node:os";
import path from "node:path";

import { type IRuntimePartContext, WindowsDriveReader } from "@noldova/desktop.runtime";
import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { Resources as ProtocolResources, type TerminalInputMark, TerminalRunOutcome, TerminalShellKind, TerminalSize, WindowsPty } from "@noldova/terminal.protocol";
import { vi } from "vitest";

import type { IPtyProcess } from "../../src/interfaces/i-pty-process.ts";
import { Shell } from "../../src/models/shell.ts";
import { Resources } from "../../src/resources.ts";
import type { CommandPromptFolder } from "../../src/services/command-prompt-folder.ts";
import { CommandPromptFolders } from "../../src/services/command-prompt-folders.ts";
import { CommandRunner } from "../../src/services/command-runner.ts";
import { CompletionSource } from "../../src/services/completion-source.ts";
import { ContextPtySpawner } from "../../src/services/context-pty-spawner.ts";
import { FileSystemReader } from "../../src/services/file-system.reader.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakeCommandRunner } from "./fake-command-runner.fixture.ts";
import { SessionRecorder } from "./session-recorder.fixture.ts";
import type { SupervisedTerminals } from "./supervised-terminals.fixture.ts";

const WAIT_MS: number = 10_000;
const SEQUENCES: RegExp = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\))/gu;
const CMD: string = path.win32.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe");
const SHELL: Shell = new Shell("cmd", "Command Prompt", TerminalShellKind.CommandPrompt, CMD, [], false);

export class RealCommandPrompt {
  private readonly recorder: SessionRecorder = new SessionRecorder();
  private readonly source: CompletionSource = new CompletionSource(new FileSystemReader(), new FakeCommandRunner(), process.platform, homedir(), new FakeModuleLog(),
    WindowsDriveReader.create());
  private readonly folders: CommandPromptFolders;
  private readonly session: TerminalSession;

  private constructor(pty: IPtyProcess, context: IRuntimePartContext) {
    this.folders = new CommandPromptFolders(new FileSystemReader(), WindowsDriveReader.create(), new CommandRunner(context), process.env["SystemRoot"]);
    this.session = new TerminalSession("s1", Resources.cmdId, new TerminalSize(200, 30), pty, null, new WindowsPty(26_100), null, ProtocolResources.defaultStoredLimit,
      this.recorder, Resources.maximumAgentTextLength, TerminalShellKind.CommandPrompt, true);
    this.session.followCommandPromptFolder(async t => !Object.isNull(await this.folders.readLocalOrNullAsync(t)));
  }

  public static async openAsync(terminals: SupervisedTerminals, folder: string): Promise<RealCommandPrompt> {
    const environment: Record<string, string> = Object.fromEntries(Object.entries(process.env)
      .flatMap(([name, value]) => Object.isUndefined(value) || name.toUpperCase() === "PROMPT" ? [] : [[name, value]]));
    const prompt: RealCommandPrompt = new RealCommandPrompt(await new ContextPtySpawner(terminals.context).spawnAsync(CMD, [], folder, 200, 30, environment, false), terminals.context);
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
      this.session.write(keys, this.session.inputPeriod, true, true);
      await vi.waitFor(() => assert.ok(this.session.text.endOffset > before, `No echo of ${keys}: ${this.recorder.text.slice(-200)}`), { timeout: WAIT_MS });
    }
  }

  public get reported(): readonly string[] {
    return this.recorder.cwds.map(t => t.cwd);
  }

  public async waitForFolderAsync(folder: string): Promise<void> {
    await vi.waitFor(() => assert.equal(this.reported.at(-1), folder), { timeout: WAIT_MS });
  }

  public async enterAsync(line: string, answer: string): Promise<void> {
    const before: number = this.recorder.text.length;
    if (line.length > 0) {
      this.session.write(line, this.session.inputPeriod, true, true);
      await vi.waitFor(() => assert.ok(this.readSince(before).includes(line), `No echo of ${line}: ${this.readSince(before)}`), { timeout: WAIT_MS });
    }
    let read: number;
    do {
      read = this.recorder.text.length;
      await this.follower.typeLineAsync(async () => false, () => true, () => assert.fail("Nothing is typed here."));
    } while (this.recorder.text.length !== read);
    const from: number = this.recorder.text.length;
    this.session.write("\r", this.session.inputPeriod, true, true);
    await vi.waitFor(() => assert.ok(this.readSince(from).includes(answer), `No ${answer} after ${line}: ${this.readSince(from)}`), { timeout: WAIT_MS });
  }

  public async waitForPromptAsync(): Promise<void> {
    assert.ok(!Object.isNull(await this.follower.waitForFolderAsync(() => this.session.hasExited)), this.recorder.text.slice(-200));
  }

  public press(keys: string): void {
    this.session.write(keys, this.session.inputPeriod, true, true);
  }

  public async moveAsync(asked: string): Promise<string | null> {
    const folder: string | null = await this.folders.findOrNullAsync(asked);
    if (Object.isNull(folder))
      return null;
    const outcome: TerminalRunOutcome = await this.follower.typeLineAsync(async () => !await this.folders.hasAutoRunAsync(), () => this.session.hasExited,
      () => this.session.write(Resources.formatCommandPromptMove(folder), this.session.inputPeriod));
    return outcome === TerminalRunOutcome.Typed ? await this.follower.waitForFolderAsync(() => this.session.hasExited) : outcome;
  }

  public async runAsync(line: string, answer: string): Promise<void> {
    await this.typeAsync(line);
    const from: number = this.recorder.text.length;
    this.session.write("\r", this.session.inputPeriod, true, true);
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

  private get follower(): CommandPromptFolder {
    assert.ok(!Object.isNull(this.session.commandPromptFolder));
    return this.session.commandPromptFolder;
  }

  private readSince(offset: number): string {
    return this.recorder.text.slice(offset).replace(SEQUENCES, String.empty);
  }

  private async waitForAsync(text: string): Promise<void> {
    await vi.waitFor(() => assert.ok(this.recorder.text.includes(text), this.recorder.text), { timeout: WAIT_MS });
  }
}
