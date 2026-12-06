/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { ToolCall } from "@noldova/desktop.runtime";
import { afterEach, describe, it, vi } from "vitest";

import { AnswerDeadline } from "../../../src/tools/models/answer-deadline.ts";
import { ToolCallContext } from "../../../src/tools/models/tool-call-context.ts";
import { createBindings, SCOPE, SESSION_ID } from "../../fixtures/tool-call-contexts.fixture.ts";

class AnswerDeadlines {
  public static create(deadline: number, signal: AbortSignal): AnswerDeadline {
    return new AnswerDeadline(new ToolCallContext(new ToolCall(SESSION_ID, SCOPE, createBindings(), {}, deadline, signal)));
  }
}

describe("AnswerDeadline", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends a second before the call's deadline, and not before", async () => {
    vi.useFakeTimers({ now: 0 });
    const answering: AnswerDeadline = AnswerDeadlines.create(10_000, new AbortController().signal);

    await vi.advanceTimersByTimeAsync(8_999);
    const before: boolean = answering.signal.aborted;
    await vi.advanceTimersByTimeAsync(1);

    assert.deepEqual([before, answering.signal.aborted], [false, true]);
  });

  it("ends when the call ends, and at once for a call that already ended", () => {
    const call: AbortController = new AbortController();
    const answering: AnswerDeadline = AnswerDeadlines.create(Date.now() + 30_000, call.signal);
    const ended: AbortController = new AbortController();
    ended.abort();

    call.abort();

    assert.deepEqual([answering.signal.aborted, AnswerDeadlines.create(Date.now() + 30_000, ended.signal).signal.aborted], [true, true]);
    answering.end();
  });

  it("stays open after it is ended, whatever the call or the clock does", async () => {
    vi.useFakeTimers({ now: 0 });
    const call: AbortController = new AbortController();
    const answering: AnswerDeadline = AnswerDeadlines.create(10_000, call.signal);

    answering.end();
    await vi.advanceTimersByTimeAsync(10_000);
    call.abort();

    assert.equal(answering.signal.aborted, false);
  });
});
