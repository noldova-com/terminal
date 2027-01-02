/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { Resources as ProtocolResources, type TerminalAttachment, type TerminalInputEdge, type TerminalInputMark, type TerminalInputStart, TerminalShellKind, TerminalSize, WindowsPty } from "@noldova/terminal.protocol";
import { afterEach, describe, it, vi } from "vitest";

import { Resources } from "../../src/resources.ts";
import { TerminalMirror } from "../../src/services/terminal-mirror.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";
import { SessionRecorder } from "../fixtures/session-recorder.fixture.ts";

class PromptMark {
  public readonly edge: TerminalInputEdge;
  public readonly column: number | null;

  public constructor(edge: TerminalInputEdge, column: number | null) {
    this.edge = edge;
    this.column = column;
  }
}

class PromptFixture {
  public readonly process: FakePtyProcess = new FakePtyProcess();
  public readonly recorder: SessionRecorder = new SessionRecorder();
  public readonly session: TerminalSession;

  public constructor(isPersonTerminal: boolean = true, kind: TerminalShellKind = TerminalShellKind.CommandPrompt) {
    this.session = new TerminalSession("s1", Resources.cmdId, new TerminalSize(80, 24), this.process, null, new WindowsPty(26_100), null,
      ProtocolResources.defaultStoredLimit, this.recorder, Resources.maximumAgentTextLength, kind, isPersonTerminal);
    this.process.commandPromptFolder = "C:\\work";
    this.process.emitData("C:\\work>");
  }

  public get marks(): readonly PromptMark[] {
    return this.recorder.outputs.flatMap(t => t.inputs).map((t: TerminalInputMark) => new PromptMark(t.edge, t.start?.column ?? null));
  }

  public async typeAsync(text: string): Promise<void> {
    this.session.write(text, this.session.inputPeriod, true, true);
    await this.settleAsync();
    this.process.emitData(text);
    await this.settleAsync();
  }

  public async enterAsync(answer: string = "\r\nfiles\r\n\r\nC:\\work>"): Promise<void> {
    this.session.write("\r", this.session.inputPeriod, true, true);
    this.process.emitData(answer);
    await this.settleAsync();
  }

  public async settleAsync(): Promise<void> {
    await vi.advanceTimersByTimeAsync(Resources.batchMilliseconds);
  }

  public async endAsync(): Promise<void> {
    this.session.write("x", this.session.inputPeriod);
    await this.session.disposeAsync();
    vi.useRealTimers();
  }

  public static create(isPersonTerminal: boolean = true, kind: TerminalShellKind = TerminalShellKind.CommandPrompt): PromptFixture {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    return new PromptFixture(isPersonTerminal, kind);
  }
}

describe("CommandPromptLine", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("finds the line at its first key, reads the folder once a line, and records the command entered there, without a command event", async () => {
    const fixture: PromptFixture = PromptFixture.create();

    for (const key of ["d", "i", "r"])
      await fixture.typeAsync(key);
    const reads: number = fixture.process.folderReads;
    await fixture.enterAsync();
    await fixture.typeAsync("ver");
    await fixture.enterAsync();

    assert.deepEqual([reads, fixture.process.folderReads, fixture.recorder.lines], [1, 2, ["dir", "ver"]]);
    assert.deepEqual(fixture.marks, [new PromptMark("Start", 8), new PromptMark("End", null), new PromptMark("Start", 8), new PromptMark("End", null)]);
    assert.deepEqual([fixture.recorder.commands, fixture.recorder.starts, fixture.recorder.promptStarts, fixture.recorder.commandEnds, fixture.recorder.cwds,
      fixture.session.cwd, fixture.session.commands.isWaitingAtPrompt], [[], [], [], [], [], null, false]);
    await fixture.endAsync();
  });

  it("sends the key without waiting for the folder", async () => {
    const fixture: PromptFixture = PromptFixture.create();
    vi.spyOn(fixture.process, "readCommandPromptFolderAsync").mockReturnValue(new Promise<string | null>(() => undefined));

    fixture.session.write("d", fixture.session.inputPeriod, true, true);

    assert.deepEqual(fixture.process.writes, ["d"]);
    await fixture.endAsync();
  });

  it("knows no line with a prompt of the person's own, while a program runs, or for a prompt a program printed", async () => {
    const fixture: PromptFixture = PromptFixture.create();
    fixture.process.emitData("\r\n[work] ");
    await fixture.typeAsync("dir");
    await fixture.enterAsync("\r\nC:\\work>");
    fixture.process.commandPromptFolder = null;
    await fixture.typeAsync("secret");
    await fixture.enterAsync();

    assert.deepEqual([fixture.recorder.lines, fixture.marks], [[], []]);
    await fixture.endAsync();
  });

  it("records nothing that starts with a space, was cancelled, or was entered before its line was known", async () => {
    const fixture: PromptFixture = PromptFixture.create();
    await fixture.typeAsync(" set key=1");
    await fixture.enterAsync();
    await fixture.typeAsync("del a");
    fixture.session.write("\u0003", fixture.session.inputPeriod, true, true);
    fixture.process.emitData("^C\r\nC:\\work>");
    await fixture.settleAsync();
    fixture.session.write("d", fixture.session.inputPeriod, true, true);
    fixture.session.write("ir\r", fixture.session.inputPeriod, true, true);
    fixture.process.emitData("dir\r\nC:\\work>");
    await fixture.settleAsync();

    assert.deepEqual([fixture.recorder.lines, fixture.marks.map(t => t.edge)], [[], ["Start", "End", "Start", "End"]]);
    await fixture.endAsync();
  });

  it("drops a line it found only after the person had entered it", async () => {
    const fixture: PromptFixture = PromptFixture.create();
    const find: typeof TerminalMirror.prototype.findInputAsync = TerminalMirror.prototype.findInputAsync;
    vi.spyOn(TerminalMirror.prototype, "findInputAsync").mockImplementation(async function (this: TerminalMirror, prompt: string) {
      const found: TerminalInputStart | null = await find.call(this, prompt);
      fixture.session.write("\r", fixture.session.inputPeriod, true, true);
      return found;
    });

    await fixture.typeAsync("d");
    const attaching: Promise<TerminalAttachment> = fixture.session.attachAsync("p1", () => []);
    await fixture.settleAsync();

    assert.deepEqual([fixture.marks, (await attaching).input], [[], null]);
    await fixture.endAsync();
  });

  it("reads no folder for an agent's text, a terminal's reply, an agent's terminal or another shell", async () => {
    const own: PromptFixture = PromptFixture.create();
    own.session.write("dir", own.session.inputPeriod);
    own.session.write("\u001b[I", own.session.inputPeriod, false);
    const agent: PromptFixture = PromptFixture.create(false);
    await agent.typeAsync("dir");
    const other: PromptFixture = PromptFixture.create(true, TerminalShellKind.Other);
    await other.typeAsync("dir");

    assert.deepEqual([own, agent, other].map(t => t.process.folderReads), [0, 0, 0]);
    for (const fixture of [own, agent, other])
      await fixture.endAsync();
  });

  it("waits with the next line until the shell answered the last one, so its key is never taken for that line", async () => {
    const fixture: PromptFixture = PromptFixture.create();
    await fixture.typeAsync("dir");
    fixture.session.write("\r", fixture.session.inputPeriod, true, true);
    fixture.session.write("v", fixture.session.inputPeriod, true, true);
    await fixture.settleAsync();
    const reads: number = fixture.process.folderReads;
    fixture.process.emitData("\r\nC:\\work>v");
    await fixture.settleAsync();
    await fixture.typeAsync("er");
    await fixture.enterAsync();

    assert.deepEqual([reads, fixture.process.folderReads, fixture.recorder.lines], [1, 2, ["dir", "ver"]]);
    await fixture.endAsync();
  });

  it("logs a folder it can't read once, and goes on as before", async () => {
    const fixture: PromptFixture = PromptFixture.create();
    vi.spyOn(fixture.process, "readCommandPromptFolderAsync").mockRejectedValue(new Error("no addon"));
    await fixture.typeAsync("dir");
    await fixture.enterAsync();
    await fixture.typeAsync("ver");
    await fixture.enterAsync();

    assert.deepEqual([fixture.recorder.failures, fixture.recorder.lines], [["s1: no addon"], []]);
    await fixture.endAsync();
  });

  it("forgets its line when the shell restarts", async () => {
    const fixture: PromptFixture = PromptFixture.create();
    await fixture.typeAsync("di");
    const next: FakePtyProcess = new FakePtyProcess();
    next.commandPromptFolder = "C:\\work";
    fixture.process.exit(0);
    fixture.session.restart(next, null, new TerminalSize(80, 24));
    next.emitData("C:\\work>");
    fixture.session.write("\r", fixture.session.inputPeriod, true, true);
    next.emitData("\r\nC:\\work>");
    await fixture.settleAsync();

    assert.deepEqual(fixture.recorder.lines, []);
    await fixture.endAsync();
  });
});
