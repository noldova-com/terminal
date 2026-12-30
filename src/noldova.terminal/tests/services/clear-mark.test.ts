/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { TerminalShellKind, TerminalSize } from "@noldova/terminal.protocol";
import { describe, it } from "vitest";

import { Resources } from "../../src/resources.ts";
import { ClearMark } from "../../src/services/clear-mark.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";
import { SessionRecorder } from "../fixtures/session-recorder.fixture.ts";

function startSession(process: FakePtyProcess): TerminalSession {
  return new TerminalSession("s1", "bash", new TerminalSize(40, 10), process, "n1", null, null, 1_000_000, new SessionRecorder(),
    Resources.maximumAgentTextLength, TerminalShellKind.Bash, true);
}

describe("ClearMark", () => {
  it("finds the last place it fits, in a short output, a long one and one that lost its start, and holds no text", () => {
    const before: string = Array.from({ length: 200_000 }, (_, t) => `line ${t} ü\r\n`).join("");
    const prompt: string = `marks ${"that repeat at each prompt ".repeat(40)}$ `;
    const markOf: (...sent: string[]) => string = (...sent) => {
      const received: ClearMark = new ClearMark();
      sent.forEach(t => received.append(t));
      return received.toText();
    };
    const mark: string = markOf(...before.match(/[^]{1,5000}/gu) ?? [], prompt);

    assert.equal(ClearMark.find(mark, `${before}${prompt}later${prompt}`, false), before.length + prompt.length);
    assert.equal(ClearMark.find(mark, `${before.slice(-100_000)}${prompt}later${prompt}`, true), 100_000 + prompt.length);
    assert.equal(ClearMark.find(mark, `${before.slice(-1_000)}${prompt}later`, true), 1_000 + prompt.length);
    assert.equal(ClearMark.find(mark, "all of it is later", true), null);
    assert.equal(ClearMark.find(markOf("$ "), "$ a\r\n$ b", false), 2);
    assert.equal(ClearMark.find(markOf(""), "$ a", false), null);
    assert.equal(ClearMark.find(null, "$ a", false), null);
    assert.equal(ClearMark.find("nonsense", "$ a", true), null);
    assert.doesNotMatch(mark, /line/u);
  });

  it("keeps cleared text away when the output is replayed after a crash, and leaves the prompt and what came later", async () => {
    const first: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = startSession(first);
    const early: string = `\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007secret\r\n${"words\r\n".repeat(2_000)}\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007`;
    first.emitData(early);
    const mark: string = session.clear();
    await session.disposeAsync();
    const replay: string = `${early}echo later\r\nlater\r\n\u001b]6973;A;n1\u0007$ \u001b]6973;B;n1\u0007`;

    const second: FakePtyProcess = new FakePtyProcess();
    const replayed: TerminalSession = startSession(second);
    replayed.expectReplay(replay.length, ClearMark.find(mark, replay, false));
    second.emitData(replay);
    const attachment = await replayed.attachAsync("p1", []);

    assert.match(attachment.snapshot, /^\$ echo later\r\nlater/u);
    assert.doesNotMatch(attachment.snapshot, /secret|words/u);
    assert.equal(attachment.stored.end, attachment.stored.start);
    await replayed.disposeAsync();
  });
});
