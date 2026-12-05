/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { TerminalSize } from "@noldova/terminal.protocol";
import { afterEach, describe, it, vi } from "vitest";

import { Resources } from "../../src/resources.ts";
import { ResizeDeferral } from "../../src/services/resize-deferral.ts";

class DeferralRecorder {
  public readonly sizes: string[] = [];
  public readonly deferral: ResizeDeferral = new ResizeDeferral(t => this.sizes.push(`${String(t.columns)}x${String(t.rows)}`));
}

describe("ResizeDeferral", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resizes at once when no key waits for its echo, or once the echo came", () => {
    const recorder: DeferralRecorder = new DeferralRecorder();

    recorder.deferral.resize(new TerminalSize(100, 24), true);
    recorder.deferral.typed();
    recorder.deferral.receive();
    recorder.deferral.resize(new TerminalSize(120, 24), true);

    assert.deepEqual(recorder.sizes, ["100x24", "120x24"]);
  });

  it("resizes at once when it may not wait, though a key waits for its echo", () => {
    const recorder: DeferralRecorder = new DeferralRecorder();
    recorder.deferral.typed();

    recorder.deferral.resize(new TerminalSize(100, 24), false);

    assert.deepEqual(recorder.sizes, ["100x24"]);
  });

  it("holds a resize that comes before a key's echo until the echo, and then makes only the latest size", () => {
    vi.useFakeTimers();
    const recorder: DeferralRecorder = new DeferralRecorder();
    recorder.deferral.typed();

    recorder.deferral.resize(new TerminalSize(100, 24), true);
    recorder.deferral.resize(new TerminalSize(110, 24), true);
    const held: readonly string[] = [...recorder.sizes];
    recorder.deferral.receive();

    assert.deepEqual([held, recorder.sizes, vi.getTimerCount()], [[], ["110x24"], 0]);
  });

  it("makes a held resize at the limit when no echo comes, and the next resize at once", async () => {
    vi.useFakeTimers();
    const recorder: DeferralRecorder = new DeferralRecorder();
    recorder.deferral.typed();
    recorder.deferral.resize(new TerminalSize(100, 24), true);

    await vi.advanceTimersByTimeAsync(Resources.resizeEchoMilliseconds - 1);
    const held: readonly string[] = [...recorder.sizes];
    await vi.advanceTimersByTimeAsync(1);
    recorder.deferral.resize(new TerminalSize(120, 24), true);

    assert.deepEqual([held, recorder.sizes, vi.getTimerCount()], [[], ["100x24", "120x24"], 0]);
  });

  it("drops a held resize and its limit once stopped", async () => {
    vi.useFakeTimers();
    const recorder: DeferralRecorder = new DeferralRecorder();
    recorder.deferral.typed();
    recorder.deferral.resize(new TerminalSize(100, 24), true);

    recorder.deferral.stop();
    await vi.advanceTimersByTimeAsync(Resources.resizeEchoMilliseconds);
    recorder.deferral.receive();

    assert.deepEqual([recorder.sizes, vi.getTimerCount()], [[], 0]);
  });
});
