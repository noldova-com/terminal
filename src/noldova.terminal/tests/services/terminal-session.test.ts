/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { Resources as ProtocolResources, TerminalShellKind, TerminalSize, WindowsPty, type TerminalAttachment, type TerminalCommandStarted, type TerminalLinePage, type TerminalSummary } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it, vi } from "vitest";

import { StoredLinesUnwritableException } from "../../src/exceptions/stored-lines-unwritable.exception.ts";
import type { IPtyProcess } from "../../src/interfaces/i-pty-process.ts";
import type { MirrorLine } from "../../src/models/mirror-line.ts";
import { ShellOptionsReply } from "../../src/models/shell-options-reply.ts";
import { TerminalHistoryPaths } from "../../src/models/terminal-history-paths.ts";
import { TrackedCommand } from "../../src/models/tracked-command.ts";
import { Resources } from "../../src/resources.ts";
import { DeferredPtyProcess } from "../../src/services/deferred-pty-process.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";
import { SessionRecorder } from "../fixtures/session-recorder.fixture.ts";

const MEBIBYTE: number = 1_048_576;

class RefusingRecorder extends SessionRecorder {
  public readonly refused: string[] = [];

  public override onCommandStarted(started: TerminalCommandStarted): void {
    this.refused.push(started.command);
    throw new Error("The commands are full.");
  }
}

function createSession(
  process: IPtyProcess,
  recorder: SessionRecorder,
  size: TerminalSize = new TerminalSize(80, 24),
  windowsPty: WindowsPty | null = null,
  nonce: string | null = null,
  shellKind: TerminalShellKind = TerminalShellKind.Other,
  shellId: string = "bash"): TerminalSession {
  return new TerminalSession("s1", shellId, size, process, nonce, windowsPty, null, ProtocolResources.defaultStoredLimit, recorder,
    Resources.maximumAgentTextLength, shellKind, false);
}

async function passUnderAnswerLimitAsync(): Promise<void> {
  await vi.advanceTimersByTimeAsync(Resources.cursorAnswerMilliseconds - 1);
}

function isCursorAnswer(write: string): boolean {
  return /^\u001b\[\d+;\d+R$/u.test(write);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TerminalSession", () => {

  it("sends the shell's output as numbered batches", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder);

    process.emitData("one ");
    process.emitData("two");
    await vi.waitFor(() => assert.equal(recorder.text, "one two"));
    process.emitData("!");
    await vi.waitFor(() => assert.equal(recorder.outputs.length, 2));

    assert.deepEqual(recorder.outputs.map(t => [t.sessionId, t.offset]), [["s1", 0], ["s1", 7]]);
    assert.equal(session.pid, 4_242);
    await session.disposeAsync();
  });

  it("tracks commands from the shell's marks across output chunks", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null,"n1");

    process.emitData("$ \u001b]6973;C;n1\u0007");
    process.emitData("out\n\u001b]6973;P;n1;Cwd=/work\u0007\u001b]6973;D");
    process.emitData(";n1;3\u0007");

    const expected: TrackedCommand = new TrackedCommand(2, true);
    expected.end(6, 3, "/work");
    assert.deepEqual(session.commands.lastCommand, expected);
    assert.equal(session.text.readSince(0).text, "$ out\n");
    await session.disposeAsync();
  });

  it("reports each command's end with its exit code, and without one when the mark has none or the protocol can't carry it, and each prompt's start", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null,"n1");

    process.emitData("\u001b]6973;C;n1\u0007\u001b]6973;D;n1;0\u0007\u001b]6973;D;n1;-1\u0007\u001b]6973;D;n1\u0007\u001b]6973;D;n1;-9999999999\u0007");
    process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007\u001b]6973;A;n1\u0007");

    assert.deepEqual(recorder.commandEnds.map(t => [t.sessionId, t.exitCode]), [["s1", 0], ["s1", -1], ["s1", null], ["s1", null]]);
    assert.deepEqual(recorder.promptStarts.map(t => t.sessionId), ["s1", "s1"]);
    await session.disposeAsync();
  });

  for (const hasPrompt of [false, true])
    it(`${hasPrompt ? "types a new interrupt at once" : "makes a new interrupt wait for the first prompt again"} when a close is taken back ${hasPrompt ? "after" : "before"} that prompt came, and never types what was dropped`,
      async () => {
        const process: FakePtyProcess = new FakePtyProcess();
        const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
        const prompt: string = "\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007";
        session.write("\u0003old\r", session.inputPeriod);

        session.beginClose();
        session.write("\u0003closing\r", session.inputPeriod);
        if (hasPrompt)
          process.emitData(prompt);
        session.reopen();
        session.write("\u0003new\r", session.inputPeriod);
        const before: readonly string[] = [...process.writes];
        process.emitData(prompt);

        assert.deepEqual([before, process.writes], [hasPrompt ? ["\u0003new\r"] : [], ["\u0003new\r"]]);
        await session.disposeAsync();
      });

  it("types nothing that was asked for before its shell was closed, restarted or reopened", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const next: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());
    const periods: number[] = [session.inputPeriod];
    session.beginClose();
    periods.push(session.inputPeriod);
    const closing: readonly boolean[] = periods.map(t => session.takesInputOf(t));
    session.reopen();
    periods.push(session.inputPeriod);
    session.restart(next, null, new TerminalSize(80, 24));

    for (const period of periods) {
      session.write("ls\r", period);
      session.sendFolder("\u0018", "/work", period);
    }
    session.write("date\r", session.inputPeriod);

    assert.deepEqual([closing, new Set(periods).size, process.writes, next.writes], [[false, false], 3, [], ["date\r"]]);
    await session.disposeAsync();
  });

  it("types an interrupt only once the shell's first prompt is there, also after a restart, and gives neither shell what the restart left", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const next: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    session.write("a", session.inputPeriod);
    session.write("\u0003", session.inputPeriod);
    session.typeKept("b", () => undefined);

    session.restart(next, "n2", new TerminalSize(80, 24));
    session.write("\u0003", session.inputPeriod);
    const keptNext: readonly string[] = [...next.writes];
    next.emitData("\u001b]6973;L;n2\u0007\u001b]6973;P;n2;Cwd=/work\u0007\u001b]6973;A;n2\u0007$ ");
    const keptLoaded: readonly string[] = [...next.writes];
    next.emitData("\u001b]6973;B;n2\u0007");

    assert.deepEqual([process.writes, keptNext, keptLoaded, next.writes], [["a"], [], [], ["\u0003"]]);
    await session.disposeAsync();
  });

  it("lets a second interrupt stop a start that hangs, with all that was typed before it", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");

    for (const keys of ["\u0003", "ls\r", "\u0003"])
      session.write(keys, session.inputPeriod);

    assert.deepEqual(process.writes, ["\u0003ls\r\u0003"]);
    await session.disposeAsync();
  });

  it.each(["a prompt", "the time limit"])("types nothing that waited for the start once its terminal closes, though the shell doesn't end and %s comes", async release => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    process.isEndable = false;
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    session.write("\u0003", session.inputPeriod);
    session.write("ls\r", session.inputPeriod);

    const ending: Promise<boolean> = session.endAsync();
    if (release === "a prompt")
      process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
    await vi.advanceTimersByTimeAsync(Resources.startInterruptMilliseconds);
    const hasEnded: boolean = await ending;
    await session.disposeAsync();

    assert.deepEqual([hasEnded, process.writes], [false, []]);
  });

  it("tells once why the shell didn't take the keys that waited for its start, and types no later part of them", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");
    session.write("\u0003", session.inputPeriod);
    session.write("ls\r", session.inputPeriod);
    vi.spyOn(process, "write").mockImplementationOnce(() => {
      throw new Error("The shell takes nothing.");
    });

    process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");

    assert.deepEqual([recorder.inputFailures, process.writes], [["s1: The shell takes nothing."], []]);
    await session.disposeAsync();
  });

  it.each(["the answer", "the limit"])("tells once why a Windows shell didn't take the keys that waited for its start and then for %s about the cursor", async release => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), new WindowsPty(26_100), "n1", TerminalShellKind.Other, "other");
    process.onWrite = t => {
      if (t.startsWith("\u0003"))
        throw new Error("The shell takes nothing.");
    };
    process.emitData("Hello. ");
    session.write("\u0003", session.inputPeriod);
    session.write("ls\r", session.inputPeriod);
    if (release === "the limit")
      session.resize(new TerminalSize(100, 30));

    process.emitData(`\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007${release === "the answer" ? "\u001b[6n" : String.empty}`);
    const before: number = process.writes.length;
    await vi.advanceTimersByTimeAsync(Resources.cursorAnswerMilliseconds);

    assert.deepEqual([before, recorder.inputFailures, process.writes.filter(t => !isCursorAnswer(t))], [0, ["s1: The shell takes nothing."], ["\u0003ls\r"]]);
    await session.disposeAsync();
  });

  describe("after an interrupt went to a starting shell before it was ready", () => {
    let process: FakePtyProcess;
    let recorder: SessionRecorder;
    let session: TerminalSession;

    beforeEach(() => {
      vi.useFakeTimers();
      process = new FakePtyProcess();
      recorder = new SessionRecorder();
      session = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");
    });

    afterEach(async () => {
      await session.disposeAsync();
    });

    async function interruptAsync(release: string): Promise<void> {
      session.write("\u0003", session.inputPeriod);
      if (release === "a second interrupt")
        session.write("\u0003", session.inputPeriod);
      else
        await vi.advanceTimersByTimeAsync(Resources.startInterruptMilliseconds);
    }

    function told(): number {
      return recorder.missingMarks.length;
    }

    it.each([
      ["a second interrupt", "without marks", "$ "],
      ["the time limit", "without marks", "$ "],
      ["a second interrupt", "with a prompt that never ends", "\u001b]6973;A;n1\u0007$ "]
    ])("tells once, and nothing in the terminal, when the shell goes on after %s %s, also when a marked prompt comes later", async (release, _name, prompt) => {
      await interruptAsync(release);
      process.emitData(prompt);
      await vi.advanceTimersByTimeAsync(Resources.integrationWaitMilliseconds - 1);
      const before: number = told();
      await vi.advanceTimersByTimeAsync(Resources.shellStartMilliseconds);
      const missing: number = told();

      process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
      await vi.advanceTimersByTimeAsync(Resources.shellStartMilliseconds);

      assert.deepEqual([before, missing, told()], [0, 1, 1]);
      assert.equal(recorder.text, `${prompt}\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007`);
    });

    it.each(["a second interrupt", "the time limit"])("tells nothing when a marked prompt comes soon after %s", async release => {
      await interruptAsync(release);
      process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");

      await vi.advanceTimersByTimeAsync(Resources.shellStartMilliseconds);

      assert.equal(told(), 0);
    });

    it("waits longer for the prompt of a shell that read Terminal's script, as while a slow profile runs", async () => {
      process.emitData("\u001b]6973;L;n1\u0007");
      await interruptAsync("a second interrupt");
      await vi.advanceTimersByTimeAsync(Resources.shellStartMilliseconds - 1);
      const before: number = told();

      await vi.advanceTimersByTimeAsync(1);

      assert.deepEqual([before, told()], [0, 1]);
    });

    it.each(["ends", "restarts"])("tells of a new shell on its own once the one before %s", async change => {
      await interruptAsync("a second interrupt");
      await vi.advanceTimersByTimeAsync(Resources.integrationWaitMilliseconds);
      const missing: number = told();

      if (change === "ends")
        process.exit(0);
      session.restart(new FakePtyProcess(), "n2", new TerminalSize(80, 24));
      await vi.advanceTimersByTimeAsync(0);
      const restarted: number = told();
      await interruptAsync("a second interrupt");
      await vi.advanceTimersByTimeAsync(Resources.integrationWaitMilliseconds);

      assert.deepEqual([missing, restarted, told()], [1, 1, 2]);
    });
  });

  it("holds keys while its shell doesn't run yet, or waits for the cursor's place, and tells when that wait is over", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), new WindowsPty(26_100));
    process.isKeepingInput = true;
    const held: boolean[] = [session.holds("a")];
    process.isKeepingInput = false;
    held.push(session.holds("a"));
    process.emitData("\u001b[6n");
    held.push(session.holds("a"));
    await session.waitForCursorAnswerAsync(AbortSignal.abort());
    held.push(session.holds("a"));

    await session.waitForCursorAnswerAsync(new AbortController().signal);

    assert.deepEqual([held, session.holds("a")], [[true, false, true, true], false]);
    await session.disposeAsync();
  });

  it("tells in its summary that its shell marks prompts, and from its first prompt's mark on that it has shown one, until it restarts", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");
    const marks = (): boolean[] => {
      const summary: TerminalSummary = session.toSummary("/work", false, false, null, false, null, null);
      return [summary.marksPrompts, summary.hasPrompted];
    };

    process.emitData("\u001b]6973;P;n1;Cwd=/work\u0007");
    await vi.waitFor(() => assert.equal(recorder.cwds.length, 1));
    const beforePrompt: boolean[] = marks();
    process.emitData("\u001b]6973;A;n1\u0007$ ");
    await vi.waitFor(() => assert.equal(recorder.promptStarts.length, 1));

    assert.deepEqual([beforePrompt, marks()], [[true, false], [true, true]]);
    session.restart(new FakePtyProcess(), null, new TerminalSize(80, 24));
    assert.deepEqual(marks(), [false, false]);
    await session.disposeAsync();
  });

  it("reports each command's start with its place in the output and when its Enter was written, or when the start was seen without one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");
    session.writeNote("note");
    vi.setSystemTime(1_000);
    session.write("ls\r", session.inputPeriod);
    vi.setSystemTime(2_000);

    process.emitData("ls\r\n\u001b]6973;C;n1;Cmd=ls\u0007out\r\n\u001b]6973;D;n1;0\u0007");
    vi.setSystemTime(3_000);
    process.emitData("\u001b]6973;C;n1\u0007");

    const first: string = "ls\r\n\u001b]6973;C;n1;Cmd=ls\u0007";
    const second: string = "out\r\n\u001b]6973;D;n1;0\u0007\u001b]6973;C;n1\u0007";
    const start: number = TerminalSession.toNote("note").length + first.length;
    assert.deepEqual(recorder.starts.map(t => [t.sessionId, t.offset, t.enteredAt, t.command]), [
      ["s1", start, 1_000, "ls"], ["s1", start + second.length, 3_000, null]
    ]);
    await session.disposeAsync();
  });

  it("reports a command's first printed output once, whether it comes with its start or after a delay, and none for a command that prints nothing", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");

    process.emitData("true\r\n\u001b]6973;C;n1\u0007\u001b[?25l\u001b]0;title\u0007\r\n \t\u001b[0m\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ ");
    assert.deepEqual(recorder.printed, []);
    process.emitData("\u001b]6973;B;n1\u0007ls\r\n\u001b]6973;C;n1\u0007a.txt\r\nb.txt\r\n\u001b]6973;D;n1;0\u0007");
    assert.deepEqual(recorder.printed, ["s1"]);
    process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007sleep 1; echo done\r\n\u001b]6973;C;n1\u0007\u001b[3");
    process.emitData("2m");
    assert.deepEqual(recorder.printed, ["s1"]);
    process.emitData("d");
    process.emitData("one\u001b[0m\r\n");
    assert.deepEqual(recorder.printed, ["s1", "s1"]);
    await session.disposeAsync();
  });

  it("reports no printed output for zsh's mark for a line without an end, which it erases before its next prompt", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");
    const mark: string = `\u001b[1m\u001b[7m%\u001b[27m\u001b[1m\u001b[0m${" ".repeat(79)}\r \r`;

    process.emitData(`\u001b[?2004ht\btrue\u001b[?2004l\r\r\n\u001b]6973;C;n1;Cmd=true\u0007${mark}\u001b]6973;P;n1;Cwd=/work\u0007\u001b]6973;D;n1;0\u0007`);
    assert.deepEqual(recorder.printed, []);
    process.emitData(`\u001b]6973;A;n1\u0007% \u001b]6973;B;n1\u0007printf x\r\n\u001b]6973;C;n1;Cmd=printf x\u0007x${mark}\u001b]6973;D;n1;0\u0007`);

    assert.deepEqual(recorder.printed, ["s1"]);
    await session.disposeAsync();
  });

  it("reports the first output a program draws in the alternate screen, and none for one that only switches screens", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");

    process.emitData("\u001b]6973;C;n1\u0007\u001b[?1049h\u001b[2J\u001b[H\u001b[?1049l\u001b]6973;D;n1;0\u0007");
    process.emitData("\u001b]6973;C;n1\u0007\u001b[?1049h\u001b[2J\u001b[H");
    await vi.waitFor(() => assert.deepEqual(recorder.screens, [true, false, true]));
    assert.deepEqual(recorder.printed, []);
    process.emitData("\u001b[7m top \u001b[0m");

    assert.deepEqual(recorder.printed, ["s1"]);
    await session.disposeAsync();
  });

  it("reports no printed output for a shell's banner or prompt, nor for a command whose shell restarts", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");

    process.emitData("Welcome\r\n\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007sleep 9\r\n\u001b]6973;C;n1\u0007");
    const next: FakePtyProcess = new FakePtyProcess();
    session.restart(next, "n2", new TerminalSize(80, 24));
    next.emitData("Welcome back\r\n\u001b]6973;A;n2\u0007$ ");
    next.emitData("\u001b]6973;C;n2\u0007\u001b]6973;A;n2\u0007$ typed");

    assert.deepEqual(recorder.printed, []);
    await session.disposeAsync();
  });

  it("reports each new working folder the shell's integration gives, and attaches with the last", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null,"n1");

    process.emitData("\u001b]6973;P;n1;Cwd=/work\u0007$ ");
    process.emitData("\u001b]6973;P;n1;Cwd=/work\u0007$ \u001b]6973;P;n1;Cwd=/work/a\\x3bb\u0007$ ");
    const attachment: TerminalAttachment = await session.attachAsync("p1", () => []);

    assert.deepEqual(recorder.cwds.map(t => t.toJson()), [{ sessionId: "s1", cwd: "/work" }, { sessionId: "s1", cwd: "/work/a;b" }]);
    assert.equal(attachment.cwd, "/work/a;b");
    await session.disposeAsync();
  });

  it("gives its panes the kind of shell it runs, which they read the typed line as", async () => {
    const powerShell: TerminalSession = createSession(new FakePtyProcess(), new SessionRecorder(), new TerminalSize(80, 24), null,"n1", TerminalShellKind.PowerShell);
    const other: TerminalSession = createSession(new FakePtyProcess(), new SessionRecorder());

    assert.deepEqual([(await powerShell.attachAsync("p1", () => [])).shellKind, (await other.attachAsync("p1", () => [])).shellKind],
      [TerminalShellKind.PowerShell, TerminalShellKind.Other]);
    await powerShell.disposeAsync();
    await other.disposeAsync();
  });

  it.each([["blank", " "], ["longer than 4096 characters", "/".repeat(4_097)]])(
    "keeps the last working folder when the integration reports one %s",
    async (_: string, cwd: string) => {
      const process: FakePtyProcess = new FakePtyProcess();
      const recorder: SessionRecorder = new SessionRecorder();
      const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null,"n1");

      process.emitData(`\u001b]6973;P;n1;Cwd=/work\u0007$ \u001b]6973;P;n1;Cwd=${cwd}\u0007$ `);
      const attachment: TerminalAttachment = await session.attachAsync("p1", () => []);

      assert.deepEqual(recorder.cwds.map(t => t.cwd), ["/work"]);
      assert.equal(attachment.cwd, "/work");
      await session.disposeAsync();
    });

  it("attaches with no working folder when the shell has no integration", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder);

    process.emitData("\u001b]6973;P;n1;Cwd=/work\u0007$ ");

    assert.equal((await session.attachAsync("p1", () => [])).cwd, null);
    assert.deepEqual(recorder.cwds, []);
    await session.disposeAsync();
  });

  it("forgets the old shell's working folder when it restarts, until the new shell reports its own", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    process.emitData("\u001b]6973;P;n1;Cwd=/work/a\u0007$ ");
    const restarted: FakePtyProcess = new FakePtyProcess();

    session.restart(restarted, "n2", new TerminalSize(80, 24));

    assert.equal(session.cwd, null);
    assert.equal((await session.attachAsync("p1", () => [])).cwd, null);
    restarted.emitData("\u001b]6973;P;n2;Cwd=/work/b\u0007$ ");
    assert.equal(session.cwd, "/work/b");
    await session.disposeAsync();
  });

  it("ignores marks when the shell has no integration", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());

    process.emitData("\u001b]6973;D;n1;0\u0007");

    assert.equal(session.commands.hasMarks, false);
    await session.disposeAsync();
  });

  it("answers the shell's terminal queries from the mirror", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());

    process.emitData("\u001b[6n");

    await vi.waitFor(() => assert.deepEqual(process.writes, ["\u001b[1;1R"]));
    await session.disposeAsync();
  });

  it("writes a key typed after a Windows shell's cursor request behind the mirror's answer", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), new WindowsPty(26_100));

    process.emitData("\u001b[6n");
    session.write("e", session.inputPeriod);
    await passUnderAnswerLimitAsync();

    assert.deepEqual(process.writes, ["\u001b[1;1R", "e"]);
    await session.disposeAsync();
  });

  it("writes a key typed after another system's cursor request at once", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());

    process.emitData("\u001b[6n");
    session.write("e", session.inputPeriod);

    assert.deepEqual(process.writes, ["e"]);
    await vi.waitFor(() => assert.deepEqual(process.writes, ["e", "\u001b[1;1R"]));
    await session.disposeAsync();
  });

  it("reports title changes", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder);

    process.emitData("\u001b]2;make\u0007");

    await vi.waitFor(() => assert.deepEqual(recorder.titles.map(t => t.title), ["make"]));
    assert.equal(session.toSummary("/work", false, false, null, true, null, null).title, "make");
    await session.disposeAsync();
  });

  it("sends the last output before the shell's exit", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder);

    process.emitData("bye");
    process.exit(3);

    assert.equal(recorder.text, "bye");
    assert.deepEqual(recorder.exits.map(t => t.toJson()), [{ sessionId: "s1", exit: { exitCode: 3, endedBy: "Exit" } }]);
    assert.deepEqual(session.toSummary("/work", true, false, null, true, null, null).toJson(), {
      sessionId: "s1",
      shellId: "bash",
      folder: "/work",
      title: String.empty,
      exit: { exitCode: 3, endedBy: "Exit" },
      isAgentTerminal: true,
      isPanelTerminal: false,
      owner: null, opensTab: true, name: null, shellName: null, shellKind: "Other", marksPrompts: false, hasPrompted: false
    });
    await session.disposeAsync();
  });

  it("reports a terminal it was asked to end as closed", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder);

    assert.equal(await session.endAsync(), true);

    assert.equal(process.ends, 1);
    assert.deepEqual(recorder.exits.map(t => t.toJson()), [{ sessionId: "s1", exit: { exitCode: null, endedBy: "Close" } }]);
    await session.disposeAsync();
  });

  it("ends a shell that left its prompt only once it draws the next one, since bash hangs up its jobs only outside its prompt hooks", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");
    process.emitData("\u001b]6973;B;n1\u0007sleep 600 &\r\n\u001b]6973;C;n1\u0007[1] 4243\r\n");

    const ending: Promise<boolean> = session.endAsync();
    await vi.advanceTimersByTimeAsync(499);
    const endsBeforePrompt: number = process.ends;
    process.emitData("\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");

    assert.equal(await ending, true);
    assert.deepEqual([endsBeforePrompt, process.ends], [0, 1]);
    await session.disposeAsync();
  });

  it("ends a shell entered a line at its prompt only once it draws the next one, since bash only notes a hangup before readline takes a line", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
    session.write("echo $((20 + 22))\r", session.inputPeriod);
    process.emitData("echo $((20 + 22))\r\n\u001b[?2004l\r");

    const ending: Promise<boolean> = session.endAsync();
    await vi.advanceTimersByTimeAsync(499);
    const endsBeforePrompt: number = process.ends;
    process.emitData("\u001b]6973;C;n1\u000742\r\n\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");

    assert.equal(await ending, true);
    assert.deepEqual([endsBeforePrompt, process.ends], [0, 1]);
    await session.disposeAsync();
  });

  it("ends a shell typed a line before its first prompt only once it draws the next one, since readline takes the line at that prompt", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    session.write("echo $((20 + 22))\r", session.inputPeriod);
    process.emitData("echo $((20 + 22))\r\n\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007echo $((20 + 22))\r\n\u001b[?2004l\r");

    const ending: Promise<boolean> = session.endAsync();
    await vi.advanceTimersByTimeAsync(499);
    const endsBeforePrompt: number = process.ends;
    process.emitData("\u001b]6973;C;n1\u000742\r\n\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");

    assert.equal(await ending, true);
    assert.deepEqual([endsBeforePrompt, process.ends], [0, 1]);
    await session.disposeAsync();
  });

  it("ends a shell typed a line while a command ran only once it draws the prompt after that line's", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
    session.write("sleep 1\r", session.inputPeriod);
    process.emitData("sleep 1\r\n\u001b[?2004l\r\u001b]6973;C;n1\u0007");
    session.write("echo $((20 + 22))\r", session.inputPeriod);
    process.emitData("echo $((20 + 22))\r\n\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007echo $((20 + 22))\r\n\u001b[?2004l\r");

    const ending: Promise<boolean> = session.endAsync();
    await vi.advanceTimersByTimeAsync(499);
    const endsBeforePrompt: number = process.ends;
    process.emitData("\u001b]6973;C;n1\u000742\r\n\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");

    assert.equal(await ending, true);
    assert.deepEqual([endsBeforePrompt, process.ends], [0, 1]);
    await session.disposeAsync();
  });

  it("ends a shell that doesn't draw its prompt within 500 ms, and one waiting at its prompt, pasted lines without an Enter, or without marks at once", async () => {
    vi.useFakeTimers();
    const busy: FakePtyProcess = new FakePtyProcess();
    const busySession: TerminalSession = createSession(busy, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    busy.emitData("\u001b]6973;C;n1\u0007");
    const entered: FakePtyProcess = new FakePtyProcess();
    const enteredSession: TerminalSession = createSession(entered, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    entered.emitData("\u001b]6973;B;n1\u0007");
    enteredSession.write("exec sleep 600\r", enteredSession.inputPeriod);
    const idle: FakePtyProcess = new FakePtyProcess();
    const idleSession: TerminalSession = createSession(idle, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    idle.emitData("\u001b]6973;B;n1\u0007");
    idleSession.write("sleep 600", idleSession.inputPeriod);
    const pasted: FakePtyProcess = new FakePtyProcess();
    const pastedSession: TerminalSession = createSession(pasted, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    pasted.emitData("\u001b]6973;B;n1\u0007");
    pastedSession.write("\u001b[200~sleep 1\rsleep 2\r\n\u001b[201~", pastedSession.inputPeriod);
    const plain: FakePtyProcess = new FakePtyProcess();
    const plainSession: TerminalSession = createSession(plain, new SessionRecorder());

    const endings: Promise<boolean[]> = Promise.all([busySession.endAsync(), enteredSession.endAsync()]);
    await Promise.all([idleSession.endAsync(), pastedSession.endAsync(), plainSession.endAsync()]);
    await vi.advanceTimersByTimeAsync(499);
    const endsBeforeLimit: number[] = [busy.ends, entered.ends];
    await vi.advanceTimersByTimeAsync(1);

    assert.deepEqual(await endings, [true, true]);
    assert.deepEqual([endsBeforeLimit, busy.ends, entered.ends, idle.ends, pasted.ends, plain.ends], [[0, 0], 1, 1, 1, 1, 1]);
    await Promise.all([busySession.disposeAsync(), enteredSession.disposeAsync(), idleSession.disposeAsync(), pastedSession.disposeAsync(),
      plainSession.disposeAsync()]);
  });

  it("stops waiting for the prompt of a shell that exits while it is being ended", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null, "n1");
    process.emitData("\u001b]6973;C;n1\u0007");

    const ending: Promise<boolean> = session.endAsync();
    process.exit(0);

    assert.equal(await ending, true);
    assert.deepEqual(recorder.exits.map(t => t.exit.endedBy), ["Close"]);
    await session.disposeAsync();
  });

  it("doesn't pause a shell it is ending when the shell's last output crosses 1 MiB, so the exit comes at once", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    process.isEndable = false;
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder);
    await session.attachAsync("p1", () => []);

    await session.endAsync();
    process.emitData("\r".repeat(MEBIBYTE + 1));
    process.exit(0);

    assert.deepEqual([process.pauses, recorder.exits.map(t => t.exit.endedBy)], [0, ["Close"]]);
    session.detach("p1");
    await session.disposeAsync();
  });

  it("writes input and resizes once per new size", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());

    session.write("ls\r", session.inputPeriod);
    session.resize(new TerminalSize(80, 24));
    session.resize(new TerminalSize(120, 40));

    assert.deepEqual(process.writes, ["ls\r"]);
    assert.deepEqual(process.sizes, ["120x40"]);
    await session.disposeAsync();
  });

  it("attaches a pane with a snapshot and makes the shell redraw", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), new WindowsPty(26_100));

    process.emitData("prompt$ \u001b[3");
    const attachment: TerminalAttachment = await session.attachAsync("p1", () => []);

    assert.match(attachment.snapshot, /prompt\$/u);
    assert.equal(attachment.pending, "\u001b[3");
    assert.equal(attachment.offset, 11);
    assert.deepEqual(attachment.size.toJson(), { cols: 80, rows: 24 });
    assert.equal(attachment.exit, null);
    assert.equal(attachment.windowsPty?.buildNumber, 26_100);
    assert.deepEqual(process.sizes, ["80x23", "80x24"]);
    await session.disposeAsync();
  });

  it("sends the output it still gathers before it takes the snapshot of an attach", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24));

    process.emitData("prompt$ ");
    const attaching: Promise<TerminalAttachment> = session.attachAsync("p1", () => []);
    const sent: string = recorder.text;

    assert.deepEqual([sent, (await attaching).offset], ["prompt$ ", 8]);
    await session.disposeAsync();
  });

  it("attaches a one-row terminal without a redraw", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 1));

    await session.attachAsync("p1", () => []);

    assert.deepEqual(process.sizes, []);
    await session.disposeAsync();
  });

  it("attaches to an ended terminal without a redraw", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());

    process.exit(0);
    const attachment: TerminalAttachment = await session.attachAsync("p1", () => []);

    assert.equal(attachment.exit?.exitCode, 0);
    assert.deepEqual(process.sizes, []);
    await session.disposeAsync();
  });

  it("pauses the shell for a visible pane that falls behind, and resumes when it catches up or hides", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());

    await session.attachAsync("p1", () => []);
    process.emitData("\r".repeat(MEBIBYTE + 1));
    assert.equal(process.pauses, 1);
    session.acknowledge("p1", MEBIBYTE + 1);
    await vi.waitFor(() => assert.equal(process.resumes, 1));
    process.emitData("\r".repeat(MEBIBYTE + 1));
    assert.equal(process.pauses, 2);
    session.setVisible("p1", false);
    await vi.waitFor(() => assert.equal(process.resumes, 2));
    session.detach("p1");
    await session.disposeAsync();
  });

  it("tells how long the prompt had waited as a command starts, from the resume on when the shell was paused meanwhile, and not at all without the prompt's end", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = new TerminalSession("s1", "bash", new TerminalSize(80, 24), process, "n1", null, null, ProtocolResources.defaultStoredLimit, recorder,
      Resources.maximumAgentTextLength, TerminalShellKind.Bash, true);
    await session.attachAsync("p1", () => []);
    process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
    vi.setSystemTime(Date.now() + 5_000);
    process.emitData("\u001b]6973;C;n1\u0007\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");

    process.emitData("\r".repeat(MEBIBYTE + 1));
    vi.setSystemTime(Date.now() + 5_000);
    session.setVisible("p1", false);
    await vi.waitFor(() => assert.equal(process.resumes, 1));
    process.emitData("\u001b]6973;C;n1\u0007\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ ");
    vi.setSystemTime(Date.now() + 5_000);
    process.emitData("\u001b]6973;C;n1\u0007");

    const waits: readonly number[] = recorder.promptWaits.map(t => t ?? 0);
    assert.deepEqual([waits.length, waits[0], (waits[1] ?? 0) < 1_000, waits[2]], [3, 5_000, true, 0]);
    await session.disposeAsync();
  });

  it("restarts below the old screen with the program's modes cleared, and takes typing only from the new shell", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 3));
    const modes: readonly string[] = ["\u001b[?1h", "\u001b[?1000h", "\u001b[?2004h", "\u001b[?1049h"];
    process.emitData("old output\r\n");
    process.emitData(modes.join(String.empty) + "in the program");
    const before: TerminalAttachment = await session.attachAsync("p1", () => []);
    process.exit(1);
    session.write("ignored\r", session.inputPeriod);
    const next: FakePtyProcess = new FakePtyProcess(4_243);

    session.restart(next, null, new TerminalSize(80, 4));
    process.emitData("from the old shell");
    next.emitData("new prompt$ ");
    session.write("ls\r", session.inputPeriod);
    await vi.waitFor(() => assert.match(recorder.text, /new prompt\$ $/u));
    const after: TerminalAttachment = await session.attachAsync("p2", () => []);

    assert.deepEqual(modes.map(t => before.snapshot.includes(t)), [true, true, true, true]);
    assert.deepEqual(modes.map(t => after.snapshot.includes(t)), [false, false, false, false]);
    assert.ok(after.snapshot.indexOf("old output") < after.snapshot.indexOf("new prompt$"));
    assert.equal(recorder.text, `old output\r\n${modes.join(String.empty)}in the program\u001b[?1047l\u001b[!p\u001b[?1000l\u001b[?1002l\u001b[?1003l\u001b[?1006l\u001b[?2004l\r\n\n\n\n\u001b[Hnew prompt$ `);
    assert.deepEqual([after.size.columns, after.size.rows], [80, 4]);
    assert.equal(after.offset, recorder.text.length);
    assert.equal(after.exit, null);
    assert.equal(session.hasExited, false);
    assert.equal(session.pid, 4_243);
    assert.deepEqual([process.writes, next.writes], [[], ["ls\r"]]);
    assert.equal(recorder.exits.length, 1);
    next.exit(0);
    assert.deepEqual(recorder.exits.map(t => t.exit.exitCode), [1, 0]);
    await session.disposeAsync();
  });

  it("reads the new shell's first text and password prompt after a restart, also when the old shell ended within a title", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24));
    process.emitData("old\u001b]0;unfinished");
    process.exit(1);
    const next: FakePtyProcess = new FakePtyProcess(4_243);

    session.restart(next, null, new TerminalSize(80, 24));
    const start: number = session.text.endOffset;
    next.emitData("Password: ");

    assert.equal(session.text.readRange(start, session.text.endOffset), "Password: ");
    assert.equal(session.text.isAwaitingSecret, true);
    next.exit(0);
    await session.disposeAsync();
  });

  it("keeps its panes across a restart, and starts the new shell paused while one is still behind", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());
    await session.attachAsync("p1", () => []);
    process.emitData("\r".repeat(MEBIBYTE + 1));
    process.exit(0);
    const next: FakePtyProcess = new FakePtyProcess(4_243);

    session.restart(next, null, new TerminalSize(80, 24));
    assert.equal(next.pauses, 1);
    session.acknowledge("p1", MEBIBYTE + 1 + 2_000);
    await vi.waitFor(() => assert.equal(next.resumes, 1));
    next.emitData("\r".repeat(MEBIBYTE + 1));

    assert.equal(next.pauses, 2);
    assert.deepEqual([process.pauses, process.resumes], [1, 0]);
    await session.disposeAsync();
  });

  it("tracks a pane that attached while ended once its shell restarts", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder());
    process.exit(0);
    await session.attachAsync("p1", () => []);
    const next: FakePtyProcess = new FakePtyProcess(4_243);

    session.restart(next, null, new TerminalSize(80, 24));
    next.emitData("\r".repeat(MEBIBYTE + 1));
    await session.attachAsync("p2", () => []);

    assert.deepEqual([next.pauses, next.resumes], [1, 0]);
    await session.disposeAsync();
  });

  it("starts tracking commands afresh with the new shell's integration", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    process.emitData("\u001b]6973;C;n1\u0007");
    process.exit(0);
    assert.equal(session.commands.hasMarks, true);

    session.restart(new FakePtyProcess(4_243), null, new TerminalSize(80, 24));

    assert.deepEqual([session.commands.hasMarks, session.commands.runningCommand, session.hasIntegration], [false, null, false]);
    await session.disposeAsync();
  });

  it("anchors the line where each prompt started, once the output before its mark is parsed, a run's start there, and disposes it when the next prompt starts or the shell restarts", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    process.emitData("welcome\r\n");
    const beforePrompt: Promise<MirrorLine> | null = session.promptLine;

    process.emitData("motd\r\n\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007ls\r\nfile\r\n");
    const first: MirrorLine | null = await session.promptLine;
    process.emitData("\u001b]6973;A;n1\u0007$ ");
    const second: MirrorLine | null = await session.promptLine;
    await vi.waitFor(() => assert.equal(first?.index, null));
    const run: MirrorLine = await session.anchorRunAsync();
    const lines: readonly string[] = Object.isNull(first) ? [] : (await session.readRunLinesAsync(first, second, 10)).lines.map(t => t.text);
    process.exit(0);
    session.restart(new FakePtyProcess(4_243), null, new TerminalSize(80, 24));
    await vi.waitFor(() => assert.equal(second?.index, null));

    assert.deepEqual([beforePrompt, first?.number, second?.number, run.number, run.index, session.promptLine], [null, 2, 4, 4, 4, null]);
    assert.deepEqual(lines, ["$ ls", "file"]);
    await session.disposeAsync();
  });

  it("keeps a marker on a run's start anchored at a prompt whose next prompt starts before the mirror parses up to the run's start", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null, "n1");
    process.emitData("motd\r\n\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
    await session.promptLine;

    const starting: Promise<MirrorLine> = session.anchorRunAsync();
    process.emitData("ls\r\n\u001b]6973;A;n1\u0007$ ");
    const run: MirrorLine = await starting;

    assert.deepEqual([run.number, run.index], [1, 1]);
    await session.disposeAsync();
  });

  it("detaches a pane that stays over 1 MiB behind for 10 seconds", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder);

    const attaching: Promise<TerminalAttachment> = session.attachAsync("p1", () => []);
    await vi.advanceTimersByTimeAsync(0);
    await attaching;
    process.emitData("\r".repeat(MEBIBYTE + 1));
    await vi.advanceTimersByTimeAsync(10_000);

    assert.deepEqual(recorder.detached.map(t => t.toJson()), [{ sessionId: "s1", paneId: "p1" }]);
    await session.disposeAsync();
  });

  it("stores no lines without a history folder, names an empty range, and refuses to read them", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = new TerminalSession("s1", "bash", new TerminalSize(20, 5), process, null, null, null,
      ProtocolResources.defaultStoredLimit, recorder, Resources.maximumAgentTextLength, TerminalShellKind.Other, false);

    process.emitData(Array.from({ length: 1_010 }, (_t, index) => `line ${index}\r\n`).join(String.empty));
    const attachment: TerminalAttachment = await session.attachAsync("p1", () => []);
    const reading: Promise<TerminalLinePage> = session.readLinesAsync(0, 500);

    await assert.rejects(reading, StoredLinesUnwritableException);
    assert.deepEqual(attachment.stored.toJson(), { start: 0, end: 0, dropped: 0 });
    await session.disposeAsync();
  });

  describe("with stored lines", () => {
    let folder: string = String.empty;
    let paths: TerminalHistoryPaths = new TerminalHistoryPaths(String.empty, String.empty);

    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), "terminal-session-"));
      paths = new TerminalHistoryPaths(join(folder, "s1-1.jsonl"), join(folder, "s1-2.jsonl"));
    });

    afterEach(async () => {
      await rm(folder, { recursive: true, force: true });
    });

    function createStoring(process: FakePtyProcess, recorder: SessionRecorder): TerminalSession {
      return new TerminalSession("s1", "bash", new TerminalSize(20, 5), process, null, null, paths, ProtocolResources.defaultStoredLimit, recorder,
        Resources.maximumAgentTextLength, TerminalShellKind.Other, false);
    }

    it("stores the lines that leave its scrollback, names their range in its output and attachments, and removes their files when disposed", async () => {
      const process: FakePtyProcess = new FakePtyProcess();
      const recorder: SessionRecorder = new SessionRecorder();
      const session: TerminalSession = createStoring(process, recorder);

      process.emitData(Array.from({ length: 1_010 }, (_t, index) => `line ${index}\r\n`).join(String.empty));
      const attachment: TerminalAttachment = await session.attachAsync("p1", () => []);
      const page: TerminalLinePage = await session.readLinesAsync(0, 500);
      process.emitData("$ ");
      await vi.waitFor(() => assert.equal(recorder.text.endsWith("$ "), true));
      const stored: boolean = existsSync(paths.first);
      await session.disposeAsync();

      assert.deepEqual(attachment.stored.toJson(), { start: 0, end: 6, dropped: 0 });
      assert.deepEqual(page.lines.map(t => t.text), ["line 0", "line 1", "line 2", "line 3", "line 4", "line 5"]);
      assert.deepEqual(recorder.outputs.at(-1)?.stored.toJson(), { start: 0, end: 6, dropped: 0 });
      assert.deepEqual([stored, existsSync(paths.first), existsSync(paths.second)], [true, false, false]);
    });

    it("keeps its stored lines when its shell restarts, and stores the old screen as it scrolls away", async () => {
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createStoring(process, new SessionRecorder());
      process.emitData(Array.from({ length: 1_010 }, (_t, index) => `line ${index}\r\n`).join(String.empty));
      process.exit(0);

      session.restart(new FakePtyProcess(4_243), null, new TerminalSize(20, 5));
      await session.attachAsync("p1", () => []);
      const page: TerminalLinePage = await session.readLinesAsync(0, 500);

      assert.deepEqual(page.lines.slice(0, 11).map(t => t.text), Array.from({ length: 11 }, (_t, index) => `line ${index}`));
      await session.disposeAsync();
    });
  });
});

describe("TerminalSession on ConPTY resized without a cursor request after it", () => {
  it("tells its listener which terminal ConPTY sent no request for once the limit passed", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), new WindowsPty(26_100), null, TerminalShellKind.Bash);
    process.emitData("$ ");

    session.resize(new TerminalSize(100, 24));
    await vi.advanceTimersByTimeAsync(Resources.cursorAnswerMilliseconds - 1);
    const early: readonly string[] = [...recorder.unaskedResizes];
    await vi.advanceTimersByTimeAsync(1);

    assert.deepEqual([early, recorder.unaskedResizes], [[], ["s1"]]);
    vi.useRealTimers();
    await session.disposeAsync();
  });
});

describe("TerminalSession resized at a Windows bash prompt", () => {
  const PROMPT: string = "\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007";
  const STALL: string = "\u001b[6n\u001b[24;3H";

  function createWindowsBash(process: IPtyProcess, shellKind: TerminalShellKind = TerminalShellKind.Bash,
    windowsPty: WindowsPty | null = new WindowsPty(26_100), shellId: string = "git-bash"): TerminalSession {
    return createSession(process, new SessionRecorder(), new TerminalSize(80, 24), windowsPty, "n1", shellKind, shellId);
  }

  function bellsOf(process: FakePtyProcess): readonly string[] {
    return process.writes.filter(t => t === "\u0007");
  }

  function keysOf(writes: readonly string[]): readonly string[] {
    return writes.filter(t => !isCursorAnswer(t));
  }

  it("sends the shell no Ctrl+G and holds no timer when the output after the resize stops at the cursor request and move and no key comes", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createWindowsBash(process);
    process.emitData(PROMPT);

    session.resize(new TerminalSize(100, 24));
    process.emitData(STALL);
    await vi.advanceTimersByTimeAsync(60_000);

    assert.deepEqual([bellsOf(process), vi.getTimerCount()], [[], 0]);
    vi.useRealTimers();
    await session.disposeAsync();
  });

  it("types a command whole after a resize Git Bash took without a redraw, which leaves it waiting on its cursor request, sending one Ctrl+G ahead of it", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createWindowsBash(process);
    process.emitData(PROMPT);
    session.resize(new TerminalSize(120, 30));
    process.emitData("\u001b[6n");
    process.emitData("\u001b[1;3H");
    const before: number = process.writes.length;

    session.write("echo probe-ok\r", session.inputPeriod);
    await passUnderAnswerLimitAsync();
    process.emitData("\r\u001b[K\r$ ");
    session.write("echo again\r", session.inputPeriod);

    assert.deepEqual(keysOf(process.writes.slice(before)), ["\u0007", "echo probe-ok\r", "echo again\r"]);
    await session.disposeAsync();
  });

  it("sends it ahead of the next key after a pane's attach, whose redraw resizes the shell too", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createWindowsBash(process);
    process.emitData(PROMPT);
    const attaching: Promise<TerminalAttachment> = session.attachAsync("p1", () => []);
    await vi.advanceTimersByTimeAsync(0);
    await attaching;

    process.emitData(STALL);
    session.write("e", session.inputPeriod);
    await passUnderAnswerLimitAsync();

    assert.deepEqual(process.writes.slice(-2), ["\u0007", "e"]);
    await session.disposeAsync();
  });

  it("holds a key typed while the cursor request after a resize waits for its answer behind one Ctrl+G, both written after the answer", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createWindowsBash(process);
    process.emitData(PROMPT);
    session.resize(new TerminalSize(100, 24));
    const before: number = process.writes.length;

    process.emitData("\u001b[6n");
    session.write("e", session.inputPeriod);
    await passUnderAnswerLimitAsync();

    const written: readonly string[] = process.writes.slice(before);
    assert.deepEqual([written.map(t => isCursorAnswer(t)), keysOf(written)], [[true, false, false], ["\u0007", "e"]]);
    await session.disposeAsync();
  });

  it("sends no Ctrl+G ahead of the key after the released one, once the cursor move and the redraw come", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createWindowsBash(process);
    process.emitData(PROMPT);
    session.resize(new TerminalSize(100, 24));
    process.emitData("\u001b[6n");
    session.write("e", session.inputPeriod);
    await passUnderAnswerLimitAsync();

    process.emitData("\u001b[24;3H");
    process.emitData("\r\u001b[K\r$ e");
    session.write("c", session.inputPeriod);

    assert.deepEqual([keysOf(process.writes), bellsOf(process)], [["\u0007", "e", "c"], ["\u0007"]]);
    await session.disposeAsync();
  });

  it("sends nothing when the shell redraws its prompt before the key, and one Ctrl+G ahead of a key the person types before the output stops, none after", async () => {
    vi.useFakeTimers();
    const redrawn: FakePtyProcess = new FakePtyProcess();
    const redrawnSession: TerminalSession = createWindowsBash(redrawn);
    const typed: FakePtyProcess = new FakePtyProcess();
    const typedSession: TerminalSession = createWindowsBash(typed);
    redrawn.emitData(PROMPT);
    typed.emitData(PROMPT);

    redrawnSession.resize(new TerminalSize(100, 24));
    typedSession.resize(new TerminalSize(100, 24));
    redrawn.emitData(STALL);
    typedSession.write("e", typedSession.inputPeriod);
    typed.emitData(STALL);
    redrawn.emitData(PROMPT);
    redrawnSession.write("e", redrawnSession.inputPeriod);
    typedSession.write("c", typedSession.inputPeriod);
    await passUnderAnswerLimitAsync();

    assert.deepEqual([keysOf(redrawn.writes), keysOf(typed.writes), bellsOf(typed)], [["e"], ["\u0007", "e", "c"], ["\u0007"]]);
    await redrawnSession.disposeAsync();
    await typedSession.disposeAsync();
  });

  it("holds keys typed after a resize before ConPTY's cursor request comes, and writes them after the answer behind one Ctrl+G", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createWindowsBash(process);
    process.emitData(PROMPT);
    session.resize(new TerminalSize(100, 24));
    const before: number = process.writes.length;

    session.write("e", session.inputPeriod);
    process.emitData("\u001b[6n");
    session.write("c", session.inputPeriod);
    await passUnderAnswerLimitAsync();

    const written: readonly string[] = process.writes.slice(before);
    assert.deepEqual([written.map(t => isCursorAnswer(t)), keysOf(written)], [[true, false, false, false], ["\u0007", "e", "c"]]);
    await session.disposeAsync();
  });

  for (const source of ["typed at the prompt", "kept from before the shell ran"])
    for (const release of ["the answer", "the limit"])
      it(`types no part of a line ${source} and held until ${release}, which comes while its closed terminal waits for the next prompt`, async () => {
        vi.useFakeTimers();
        const process: FakePtyProcess = new FakePtyProcess();
        process.early = `${PROMPT}\u001b[6n`;
        const deferred: DeferredPtyProcess = new DeferredPtyProcess(() => Promise.resolve(process), 80, 24, () => undefined);
        const isKept: boolean = source === "kept from before the shell ran";
        const session: TerminalSession = createWindowsBash(deferred);
        deferred.keepInput((data, failed) => session.typeKept(data, failed));
        if (isKept)
          session.write("date\r", session.inputPeriod);
        deferred.start();
        // Passes the shell's first output on without a timer, so the request in it has no answer yet.
        await setImmediate();
        if (!isKept)
          session.write("date\r", session.inputPeriod);
        if (release === "the limit") {
          // The answer to the first request leaves the one the resize waits for open.
          session.resize(new TerminalSize(100, 24));
          await vi.advanceTimersByTimeAsync(1);
        }
        const before: readonly string[] = keysOf(process.writes);

        const ending: Promise<boolean> = session.endAsync();
        await passUnderAnswerLimitAsync();
        const waiting: readonly unknown[] = [process.ends, keysOf(process.writes), process.writes.length];
        await vi.advanceTimersByTimeAsync(1);

        assert.equal(await ending, true);
        assert.deepEqual([before, waiting, process.ends, keysOf(process.writes)], [[], [0, [], 1], 1, []]);
        await session.disposeAsync();
      });

  it("sends the shell that replaced another nothing when the one it replaced lets go of its held keys as it exits", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createWindowsBash(process);
    process.emitData(PROMPT);
    session.resize(new TerminalSize(100, 24));
    session.write("e", session.inputPeriod);
    const replacement: FakePtyProcess = new FakePtyProcess();
    session.restart(replacement, "n2", new TerminalSize(100, 24));
    replacement.emitData("\u001b]6973;A;n2\u0007$ \u001b]6973;B;n2\u0007");
    session.resize(new TerminalSize(120, 24));
    replacement.emitData("\u001b[6n");

    process.exit(0);
    await passUnderAnswerLimitAsync();

    assert.deepEqual([replacement.writes.map(t => isCursorAnswer(t))], [[true]]);
    await session.disposeAsync();
  });

  it("writes a key typed after a resize ConPTY sends no cursor request for at the limit, with no Ctrl+G", async () => {
    vi.useFakeTimers();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = createWindowsBash(process);
    process.emitData(PROMPT);
    session.resize(new TerminalSize(100, 24));

    session.write("e", session.inputPeriod);
    await vi.advanceTimersByTimeAsync(Resources.cursorAnswerMilliseconds - 1);
    const held: readonly string[] = keysOf(process.writes);
    await vi.advanceTimersByTimeAsync(1);

    assert.deepEqual([held, keysOf(process.writes)], [[], ["e"]]);
    vi.useRealTimers();
    await session.disposeAsync();
  });

  it("writes a key typed after a resize of Windows PowerShell, PowerShell 7 or Command Prompt at once, since ConPTY asks them for no cursor after a resize", async () => {
    vi.useFakeTimers();
    const windows: FakePtyProcess = new FakePtyProcess();
    const windowsSession: TerminalSession = createWindowsBash(windows, TerminalShellKind.PowerShell, new WindowsPty(26_100), Resources.windowsPowerShellId);
    const seven: FakePtyProcess = new FakePtyProcess();
    const sevenSession: TerminalSession = createWindowsBash(seven, TerminalShellKind.PowerShell, new WindowsPty(26_100), Resources.pwshId);
    const cmd: FakePtyProcess = new FakePtyProcess();
    const cmdSession: TerminalSession = createWindowsBash(cmd, TerminalShellKind.CommandPrompt, new WindowsPty(26_100), Resources.cmdId);
    for (const process of [windows, seven, cmd])
      process.emitData(PROMPT);
    for (const session of [windowsSession, sevenSession, cmdSession])
      session.resize(new TerminalSize(100, 24));

    windowsSession.write("e", windowsSession.inputPeriod);
    sevenSession.write("f", sevenSession.inputPeriod);
    cmdSession.write("g", cmdSession.inputPeriod);

    assert.deepEqual([keysOf(windows.writes), keysOf(seven.writes), keysOf(cmd.writes)], [["e"], ["f"], ["g"]]);
    vi.useRealTimers();
    for (const session of [windowsSession, sevenSession, cmdSession])
      await session.disposeAsync();
  });

  it("holds a key typed after a resize of WSL or a shell of the person's own, since ConPTY may ask them for the cursor", async () => {
    vi.useFakeTimers();
    const wsl: FakePtyProcess = new FakePtyProcess();
    const wslSession: TerminalSession = createWindowsBash(wsl, TerminalShellKind.Other, new WindowsPty(26_100), "wsl-Ubuntu");
    const own: FakePtyProcess = new FakePtyProcess();
    const ownSession: TerminalSession = createWindowsBash(own, TerminalShellKind.Other, new WindowsPty(26_100), "nu");
    for (const process of [wsl, own])
      process.emitData(PROMPT);
    for (const session of [wslSession, ownSession])
      session.resize(new TerminalSize(100, 24));

    wslSession.write("e", wslSession.inputPeriod);
    ownSession.write("f", ownSession.inputPeriod);

    assert.deepEqual([keysOf(wsl.writes), keysOf(own.writes)], [[], []]);
    vi.useRealTimers();
    await wslSession.disposeAsync();
    await ownSession.disposeAsync();
  });

  it("sends nothing when, before the key, the shell is resized again, exits, restarts or the session is disposed", async () => {
    const resized: FakePtyProcess = new FakePtyProcess();
    const resizedSession: TerminalSession = createWindowsBash(resized);
    const exited: FakePtyProcess = new FakePtyProcess();
    const exitedSession: TerminalSession = createWindowsBash(exited);
    const restarted: FakePtyProcess = new FakePtyProcess();
    const restartedSession: TerminalSession = createWindowsBash(restarted);
    for (const process of [resized, exited, restarted])
      process.emitData(PROMPT);
    for (const session of [resizedSession, exitedSession, restartedSession])
      session.resize(new TerminalSize(100, 24));
    for (const process of [resized, exited, restarted])
      process.emitData(STALL);

    resizedSession.resize(new TerminalSize(120, 24));
    exited.exit(0);
    const replacement: FakePtyProcess = new FakePtyProcess();
    restartedSession.restart(replacement, "n2", new TerminalSize(100, 24));
    for (const session of [resizedSession, exitedSession, restartedSession])
      session.write("e", session.inputPeriod);

    assert.deepEqual([resized, exited, restarted, replacement].map(t => bellsOf(t)), [[], [], [], []]);
    for (const session of [resizedSession, exitedSession, restartedSession])
      await session.disposeAsync();
  });

  it("sends nothing to another shell on Windows, to bash elsewhere, or while a command runs", async () => {
    const powerShell: FakePtyProcess = new FakePtyProcess();
    const powerShellSession: TerminalSession = createWindowsBash(powerShell, TerminalShellKind.PowerShell);
    const posix: FakePtyProcess = new FakePtyProcess();
    const posixSession: TerminalSession = createWindowsBash(posix, TerminalShellKind.Bash, null);
    const running: FakePtyProcess = new FakePtyProcess();
    const runningSession: TerminalSession = createWindowsBash(running);
    powerShell.emitData(PROMPT);
    posix.emitData(PROMPT);
    running.emitData(PROMPT);
    runningSession.write("sleep 9\r", runningSession.inputPeriod);
    running.emitData("sleep 9\r\n\u001b]6973;C;n1\u0007");

    for (const session of [powerShellSession, posixSession, runningSession])
      session.resize(new TerminalSize(100, 24));
    for (const process of [powerShell, posix, running])
      process.emitData(STALL);
    for (const session of [powerShellSession, posixSession, runningSession])
      session.write("e", session.inputPeriod);

    assert.deepEqual([bellsOf(powerShell), bellsOf(posix), bellsOf(running)], [[], [], []]);
    for (const session of [powerShellSession, posixSession, runningSession])
      await session.disposeAsync();
  });
});

describe("TerminalSession marking the shell's line", () => {
  const PROMPT: string = "\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007";
  const COMMAND_START: string = "\u001b]6973;C;n1\u0007";

  function createMarking(process: FakePtyProcess, recorder: SessionRecorder, marksInput: boolean, size: TerminalSize = new TerminalSize(80, 24)): TerminalSession {
    return new TerminalSession("s1", "bash", size, process, "n1", null, null, ProtocolResources.defaultStoredLimit, recorder,
      Resources.maximumAgentTextLength, TerminalShellKind.Bash, marksInput);
  }

  function inputsOf(recorder: SessionRecorder): readonly string[] {
    return recorder.outputs.flatMap(t => t.inputs.map(input => `${input.edge}@${input.offset}`));
  }

  it("marks where the line starts and ends in its output, and reads each command a person started", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true);

    process.emitData(PROMPT);
    process.emitData("ls -la");
    process.emitData(`\r\n${COMMAND_START}out\r\n\u001b]6973;D;n1;0\u0007`);
    await vi.waitFor(() => assert.equal(recorder.commands.length, 1));
    await vi.waitFor(() => assert.equal(recorder.text.length, 65));

    assert.deepEqual(inputsOf(recorder), ["End@12", "Start@26", "End@46", "End@65"]);
    assert.deepEqual(recorder.commands, ["ls -la"]);
    await session.disposeAsync();
  });

  it("tells its listener, with the reason, a started command its listener could not keep", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: RefusingRecorder = new RefusingRecorder();
    const session: TerminalSession = createMarking(process, recorder, true);
    const failure: Promise<string> = recorder.nextFailureAsync();

    process.emitData(PROMPT);
    process.emitData("ls -la");
    process.emitData(`\r\n${COMMAND_START}`);

    assert.equal(await failure, "s1: The commands are full.");
    assert.deepEqual(recorder.refused, ["ls -la"]);
    await session.disposeAsync();
  });

  it("marks where a command over several lines goes on after the continuation prompt the shell marked", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true);

    process.emitData(PROMPT);
    process.emitData("echo 'a\r\n> \u001b]6973;F;n1\u0007b'");
    await vi.waitFor(() => assert.equal(recorder.text.length, 51));

    assert.deepEqual(inputsOf(recorder), ["End@12", "Start@26", "Continuation@49"]);
    await session.disposeAsync();
  });

  it("reads a command wrapped over rows whole, a command over several lines by its first, and none for an empty line or one starting with a space", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true, new TerminalSize(20, 6));

    process.emitData(`${PROMPT}echo ${"a".repeat(25)}\r\n${COMMAND_START}`);
    process.emitData(`${PROMPT}echo one \\\r\n> two\r\n${COMMAND_START}`);
    process.emitData(`${PROMPT}   \r\n${COMMAND_START}`);
    process.emitData(`${PROMPT} export TOKEN=x\r\n${COMMAND_START}`);
    process.emitData(`${PROMPT}pwd\r\n${COMMAND_START}`);
    await vi.waitFor(() => assert.equal(recorder.commands.at(-1), "pwd"));

    assert.deepEqual(recorder.commands, [`echo ${"a".repeat(25)}`, "echo one \\", "pwd"]);
    await session.disposeAsync();
  });

  it("keeps the command the shell gave in its mark, by its first line, so a right prompt the line keeps isn't part of it, and the screen's line for a mark without one", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true, new TerminalSize(40, 6));

    process.emitData(`${PROMPT}git status\u001b[30G~/repo 10:42\r\n\u001b]6973;C;n1;Cmd=git status\u0007`);
    process.emitData(`${PROMPT}echo one \\\r\n> two\r\n\u001b]6973;C;n1;Cmd=echo one \\x5c\\x0atwo\u0007`);
    process.emitData(`${PROMPT} export TOKEN=x\r\n\u001b]6973;C;n1;Cmd= export TOKEN=x\u0007`);
    process.emitData(`${PROMPT}pwd\r\n\u001b]6973;C;n1;Cmd=\u0007`);
    await vi.waitFor(() => assert.equal(recorder.commands.at(-1), "pwd"));

    assert.deepEqual(recorder.commands, ["git status", "echo one \\", "pwd"]);
    await session.disposeAsync();
  });

  it("reads the line without the right prompt the shell marked on its row when the mark gives no command, and the whole row once typed text reaches it", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true, new TerminalSize(40, 6));
    const rightPrompt: string = "\u001b[30G\u001b]6973;R;n1\u0007~/repo\u001b[3G";

    process.emitData(`${PROMPT}${rightPrompt}ls -la\r\n\u001b]6973;C;n1;Cmd=\u0007`);
    process.emitData(`${PROMPT}${rightPrompt}echo ${"x".repeat(30)}\r\n${COMMAND_START}`);
    await vi.waitFor(() => assert.equal(recorder.commands.length, 2));

    assert.deepEqual(recorder.commands, ["ls -la", `echo ${"x".repeat(30)}`]);
    await session.disposeAsync();
  });

  it("reads the typed line without the right prompts the shell marked the end of since the prompt, the last one's text until its end comes", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true);
    const rightPrompt: string = "\u001b[30G\u001b]6973;R;n1\u0007~/repo\u001b]6973;E;n1\u0007\u001b[3G";

    process.emitData(`${PROMPT}${rightPrompt}`);
    await vi.waitFor(() => assert.equal(session.readPromptLine(), String.empty));
    process.emitData("ls");
    process.emitData(`${rightPrompt}x`);
    await vi.waitFor(() => assert.equal(session.readPromptLine(), "lsx"));
    process.emitData("\u001b]6973;R;n1\u0007~/r");
    await vi.waitFor(() => assert.equal(session.readPromptLine(), "lsx~/r"));
    process.emitData("\u001b]6973;E;n1\u0007y\u001b]6973;E;n1\u0007z");
    await vi.waitFor(() => assert.equal(session.readPromptLine(), "lsxyz"));
    process.emitData(`${PROMPT}\u001b]6973;E;n1\u0007a`);
    await vi.waitFor(() => assert.equal(session.readPromptLine(), "a"));
    process.emitData(`${rightPrompt}\u001b]6973;B;n1\u0007b`);
    await vi.waitFor(() => assert.equal(session.readPromptLine(), "b"));

    await vi.waitFor(() => assert.equal(inputsOf(recorder).filter(t => t.startsWith("RightPrompt@")).length, 4));
    assert.equal(inputsOf(recorder).some(t => t.startsWith("RightPromptEnd")), false);
    await session.disposeAsync();
  });

  it("attaches with the column the shell marked a right prompt at on the line's row, and none for a prompt without one", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true, new TerminalSize(40, 6));

    process.emitData(`\u001b]6973;R;n1\u0007top\r\n${PROMPT}\u001b[30G\u001b]6973;R;n1\u0007~/repo\u001b[3Ggit`);
    await vi.waitFor(() => assert.equal(inputsOf(recorder).filter(t => t.startsWith("RightPrompt@")).length, 2));
    const marked: TerminalAttachment = await session.attachAsync("p1", () => []);
    process.emitData(`\r\n${COMMAND_START}${PROMPT}`);
    const unmarked: TerminalAttachment = await session.attachAsync("p2", () => []);

    assert.deepEqual([marked.input?.toJson(), unmarked.input?.toJson()], [{ rowsAbove: 0, column: 2, rightPrompt: 29 }, { rowsAbove: 0, column: 2, rightPrompt: null }]);
    await session.disposeAsync();
  });

  it("reads the line from where a prompt that redraws itself in place starts it again", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true);

    process.emitData(`${PROMPT}gi`);
    process.emitData(`\r\u001b[K\u001b]6973;A;n1\u0007main $ \u001b]6973;B;n1\u0007git status\r\n${COMMAND_START}`);
    await vi.waitFor(() => assert.equal(recorder.commands.length, 1));

    assert.deepEqual(recorder.commands, ["git status"]);
    await session.disposeAsync();
  });

  it("attaches with where the line starts and the shell's commands at a prompt, and with neither once the shell left it", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true);

    process.emitData(`top\r\n${PROMPT}ls`);
    const atPrompt: TerminalAttachment = await session.attachAsync("p1", () => ["ls -la"]);
    process.emitData(`\r\n${COMMAND_START}`);
    const running: TerminalAttachment = await session.attachAsync("p2", () => ["ls", "ls -la"]);

    assert.deepEqual(atPrompt.input?.toJson(), { rowsAbove: 0, column: 2, rightPrompt: null });
    assert.deepEqual(atPrompt.commands, ["ls -la"]);
    assert.equal(running.input, null);
    assert.deepEqual(running.commands, ["ls", "ls -la"]);
    await session.disposeAsync();
  });

  it("ends the line when the shell restarts", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, true);
    process.emitData(`${PROMPT}ls`);
    process.exit(0);

    session.restart(new FakePtyProcess(4_243), "n2", new TerminalSize(80, 24));
    const attachment: TerminalAttachment = await session.attachAsync("p1", () => []);
    await vi.waitFor(() => assert.equal(inputsOf(recorder).length, 3));

    assert.deepEqual(inputsOf(recorder).map(t => t.split("@")[0]), ["End", "Start", "End"]);
    assert.equal(attachment.input, null);
    assert.deepEqual(recorder.commands, []);
    await session.disposeAsync();
  });

  it("marks no line and reads no command for an agent's terminal", async () => {
    const process: FakePtyProcess = new FakePtyProcess();
    const recorder: SessionRecorder = new SessionRecorder();
    const session: TerminalSession = createMarking(process, recorder, false);

    process.emitData(`${PROMPT}ls`);
    const atPrompt: TerminalAttachment = await session.attachAsync("p1", () => ["ls -la"]);
    process.emitData(`\r\n${COMMAND_START}out\r\n`);
    await session.attachAsync("p2", () => []);
    await vi.waitFor(() => assert.match(recorder.text, /out\r\n$/u));

    assert.deepEqual(inputsOf(recorder), []);
    assert.deepEqual([atPrompt.input, atPrompt.commands], [null, []]);
    assert.deepEqual(recorder.commands, []);
    await session.disposeAsync();
  });

  describe("asking the shell's own completers for the command's options", () => {
    const KEYS: string = "\u001b[24;7~";
    const BOUND_PROMPT: string = "\u001b]6973;P;n1;Options=1\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007";

    function createBoundSession(process: FakePtyProcess): TerminalSession {
      const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null,"n1", TerminalShellKind.Bash);
      process.emitData(BOUND_PROMPT);
      return session;
    }

    it("sends the binding's keys at the prompt and takes the options mark that answers them, which the panes' line never ends at", async () => {
      const process: FakePtyProcess = new FakePtyProcess();
      const recorder: SessionRecorder = new SessionRecorder();
      const session: TerminalSession = createSession(process, recorder, new TerminalSize(80, 24), null,"n1", TerminalShellKind.Bash);
      process.emitData(BOUND_PROMPT);

      const reply: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\u001b]6973;O;n1;--all;--a\\x3bb\u0007");
      const answered: ShellOptionsReply = await reply;

      assert.deepEqual([answered.options, answered.isTimedOut, process.writes], [["--all", "--a;b"], false, [KEYS]]);
      assert.equal(session.commands.isWaitingAtPrompt, true);
      await session.disposeAsync();
    });

    it("asks nothing before a prompt says the binding is in place, after one says it isn't, while a command runs, or without the integration", async () => {
      const unmarked: FakePtyProcess = new FakePtyProcess();
      const plain: TerminalSession = createSession(unmarked, new SessionRecorder(), new TerminalSize(80, 24), null,null, TerminalShellKind.Bash);
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createSession(process, new SessionRecorder(), new TerminalSize(80, 24), null,"n1", TerminalShellKind.Bash);
      process.emitData("\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
      const beforeBinding: ShellOptionsReply = await session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData(BOUND_PROMPT + "\u001b]6973;C;n1\u0007");
      const running: ShellOptionsReply = await session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\u001b]6973;D;n1;0\u0007\u001b]6973;P;n1;Options=0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
      const unbound: ShellOptionsReply = await session.askOptionsAsync(KEYS, session.inputPeriod);

      assert.deepEqual([beforeBinding, running, unbound, await plain.askOptionsAsync(KEYS, plain.inputPeriod)], [
        ShellOptionsReply.none, ShellOptionsReply.none, ShellOptionsReply.none, ShellOptionsReply.none]);
      assert.deepEqual([process.writes, unmarked.writes], [[], []]);
      await Promise.all([session.disposeAsync(), plain.disposeAsync()]);
    });

    it("ends a request without options when the person types, not at a pane's reply, and drops its answer when it comes", async () => {
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createBoundSession(process);

      const repliedOver: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      session.write("\u001b[I", session.inputPeriod, false);
      process.emitData("\u001b]6973;O;n1;--kept\u0007");
      const kept: ShellOptionsReply = await repliedOver;
      const typedOver: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      session.write("a", session.inputPeriod);
      const cancelled: ShellOptionsReply = await typedOver;
      const next: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\u001b]6973;O;n1;--late\u0007\u001b]6973;O;n1;--next\u0007");

      assert.deepEqual([kept.options, cancelled, (await next).options], [["--kept"], ShellOptionsReply.none, ["--next"]]);
      await session.disposeAsync();
    });

    it("keeps a request waiting while the shell redraws its prompt in place, as zsh can before it answers, and takes the answer", async () => {
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createBoundSession(process);
      process.emitData("ls\r\n\u001b]6973;C;n1\u0007\u001b]6973;P;n1;Cwd=/work\u0007\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007git -");
      const redraw: string = "\r\r\u001b[J\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007git -";

      const reply: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData(`${redraw}${redraw}\u001b]6973;O;n1;--all\u0007`);

      assert.deepEqual((await reply).options, ["--all"]);
      await session.disposeAsync();
    });

    it("ends a request waiting at a new prompt with no command's end, as zsh's after Ctrl+C or an empty line, so a later request gets its own answer", async () => {
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createBoundSession(process);
      process.emitData("git -");

      const interrupted: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("^C\r\n\u001b]6973;P;n1;Cwd=/work\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007git -");
      const ended: ShellOptionsReply = await interrupted;
      const later: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\u001b]6973;O;n1;--all\u0007");

      assert.deepEqual([ended, (await later).options], [ShellOptionsReply.none, ["--all"]]);
      await session.disposeAsync();
    });

    it("ends the requests waiting at a new prompt after a command's end or when a command starts, and drops an answer no request waits for", async () => {
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createBoundSession(process);

      process.emitData("\u001b]6973;O;n1;--unasked\u0007");
      const endedOver: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\r\n\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
      const reprompted: ShellOptionsReply = await endedOver;
      const startedOver: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\r\n\u001b]6973;C;n1\u0007");
      const started: ShellOptionsReply = await startedOver;
      process.emitData("\u001b]6973;D;n1;0\u0007\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007");
      const answered: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\u001b]6973;O;n1;--all\u0007");

      assert.deepEqual([reprompted, started, (await answered).options], [ShellOptionsReply.none, ShellOptionsReply.none, ["--all"]]);
      await session.disposeAsync();
    });

    it("asks nothing for a request meant for a shell before the last restart, and gives a shell that lives on after a failed restart no plain Tab for a request it waited out", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createBoundSession(process);
      const { inputPeriod } = session;

      const waiting: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, inputPeriod);
      session.beginClose();
      session.reopen();
      vi.advanceTimersByTime(3_500);
      await waiting;
      const old: ShellOptionsReply = await session.askOptionsAsync(KEYS, inputPeriod);

      assert.deepEqual([old, process.writes], [ShellOptionsReply.none, [KEYS]]);
      await session.disposeAsync();
    });

    it("gives the shell a plain Tab when no answer comes in time, and drops the late answer", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createBoundSession(process);
      const first: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\u001b]6973;O;n1;--first\u0007");
      await first;

      const late: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      vi.advanceTimersByTime(499);
      const writesBefore: readonly string[] = [...process.writes];
      vi.advanceTimersByTime(1);
      const timedOut: ShellOptionsReply = await late;
      const next: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      process.emitData("\u001b]6973;O;n1;--late\u0007\u001b]6973;O;n1;--next\u0007");

      assert.deepEqual([writesBefore, timedOut, (await next).options, process.writes],
        [[KEYS, KEYS], ShellOptionsReply.timedOut, ["--next"], [KEYS, KEYS, "\t", KEYS]]);
      await session.disposeAsync();
    });

    it("waits 3.5 seconds for a shell's first answer, as a loaded runner's fresh Windows PowerShell can take over 2 seconds, and again after a restart", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = createBoundSession(process);

      const slow: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      vi.advanceTimersByTime(3_499);
      process.emitData("\u001b]6973;O;n1;--slow\u0007");
      const slowOptions: readonly string[] | null = (await slow).options;
      const warm: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      vi.advanceTimersByTime(500);
      const warmReply: ShellOptionsReply = await warm;
      const restarted: FakePtyProcess = new FakePtyProcess();
      session.restart(restarted, "n1", new TerminalSize(80, 24));
      restarted.emitData(BOUND_PROMPT);
      const cold: Promise<ShellOptionsReply> = session.askOptionsAsync(KEYS, session.inputPeriod);
      vi.advanceTimersByTime(3_499);
      const writesBefore: readonly string[] = [...restarted.writes];
      vi.advanceTimersByTime(1);

      assert.deepEqual([slowOptions, warmReply, writesBefore, await cold, restarted.writes],
        [["--slow"], ShellOptionsReply.timedOut, [KEYS], ShellOptionsReply.timedOut, [KEYS, "\t"]]);
      await session.disposeAsync();
    });
  });
});
