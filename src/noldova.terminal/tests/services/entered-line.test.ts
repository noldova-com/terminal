/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { Resources as ProtocolResources, TerminalShellKind, TerminalSize } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it } from "vitest";

import { Resources } from "../../src/resources.ts";
import { EnteredLine } from "../../src/services/entered-line.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";
import { SessionRecorder } from "../fixtures/session-recorder.fixture.ts";

const SIZE: TerminalSize = new TerminalSize(80, 24);
const PROMPT_START: string = "\u001b]6973;A;n1\u0007";
const PROMPT: string = `${PROMPT_START}$ \u001b]6973;B;n1\u0007`;
const COMMAND_START: string = "\u001b]6973;C;n1\u0007";
const COMMAND_END: string = "\u001b]6973;D;n1;0\u0007";
const FOLDER: string = "\u001b]6973;P;n1;Cwd=/work\u0007";

class LineState {
  public static readonly waiting: readonly boolean[] = [true, false, false, false];
  public static readonly started: readonly boolean[] = [false, true, false, true];
  public static readonly ended: readonly boolean[] = [false, false, false, true];
  public static readonly neverStarted: readonly boolean[] = [false, false, false, false];

  public static read(line: EnteredLine): readonly boolean[] {
    return [line.isWaiting, line.isStarted, line.isLost, line.hasMarks];
  }
}

describe("EnteredLine", () => {
  let process: FakePtyProcess;
  let session: TerminalSession;
  let line: EnteredLine;

  beforeEach(() => {
    process = new FakePtyProcess();
    session = new TerminalSession("s1", "bash", SIZE, process, "n1", null, null, ProtocolResources.defaultStoredLimit, new SessionRecorder(),
      Resources.maximumAgentTextLength, TerminalShellKind.Bash, false);
    process.emitData(PROMPT);
    line = new EnteredLine(session);
  });

  afterEach(async () => {
    await session.disposeAsync();
  });

  it("waits at the prompt it was entered at, while that prompt is drawn again and after it was drawn in place", () => {
    const atPrompt: readonly boolean[] = LineState.read(line);
    process.emitData(PROMPT_START);
    const drawing: readonly boolean[] = LineState.read(line);
    process.emitData(PROMPT.slice(PROMPT_START.length));

    assert.deepEqual([atPrompt, drawing, LineState.read(line)], [LineState.waiting, LineState.waiting, LineState.waiting]);
  });

  it("no longer waits, and never started, once a new prompt came without a mark of the line's command", () => {
    process.emitData(FOLDER + PROMPT);

    assert.deepEqual(LineState.read(line), LineState.neverStarted);
  });

  it("is started by its own command's start alone, until that command ends, and not by a later command's", () => {
    process.emitData(COMMAND_START);
    const own: readonly boolean[] = LineState.read(line);
    process.emitData(COMMAND_END);
    const ended: readonly boolean[] = LineState.read(line);
    process.emitData(PROMPT + COMMAND_START);

    assert.deepEqual([own, ended, LineState.read(line)], [LineState.started, LineState.ended, LineState.ended]);
  });

  it("has ended when its command's end came without a start", () => {
    process.emitData(COMMAND_END);

    assert.deepEqual(LineState.read(line), LineState.ended);
  });

  it("is lost once its shell ended", async () => {
    process.exit(0);
    await session.changes.waitUntilAsync(() => session.hasExited, 1_000, new AbortController().signal);

    assert.deepEqual(LineState.read(line), [false, false, true, false]);
  });

  it("is lost once its shell restarted, whatever the new shell marks", () => {
    const next: FakePtyProcess = new FakePtyProcess();
    session.restart(next, "n1", SIZE);
    next.emitData(PROMPT + COMMAND_START);

    assert.deepEqual(LineState.read(line), [false, false, true, false]);
  });
});
