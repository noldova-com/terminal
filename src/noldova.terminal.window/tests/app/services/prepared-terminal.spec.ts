/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalNames, type TerminalAttachment } from "@noldova/terminal.protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ITerminalSink } from "../../../src/app/interfaces/i-terminal-sink.ts";
import { PreparedTerminal } from "../../../src/app/services/prepared-terminal.ts";
import { TerminalConnection } from "../../../src/app/services/terminal-connection.ts";
import { Resources } from "../../../src/resources.ts";
import { FakeRuntime } from "../../fixtures/fake-runtime.fixture.ts";
import { HeldAnswer } from "../../fixtures/held-answer.fixture.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

class PaneRecorder implements ITerminalSink {
  public readonly events: string[] = [];
  public drawn: Promise<void> = Promise.resolve();

  public async drawAsync(attachment: TerminalAttachment): Promise<void> {
    this.events.push(`draw ${attachment.snapshot}`);
    await this.drawn;
  }

  public write(data: string, written: () => void): void {
    this.events.push(`write ${data}`);
    written();
  }

  public markInput(): void {
    this.events.push("input");
  }

  public markCommand(): void {
    this.events.push("step");
  }

  public addCommand(command: string): void {
    this.events.push(`command ${command}`);
  }

  public showRecorded(): void {
    this.events.push("recorded");
  }

  public follow(): void {
    this.events.push("follow");
  }

  public showTitle(title: string): void {
    this.events.push(`title ${title}`);
  }

  public showCwd(cwd: string): void {
    this.events.push(`cwd ${cwd}`);
  }

  public showExit(): void {
    this.events.push("exit");
  }

  public showRunning(): void {
    this.events.push("running");
  }

  public showLost(): void {
    this.events.push("lost");
  }
}

// The spec files share a page, where a pane of another one may still have its connection, so these terminals have names of their own.
describe("PreparedTerminal", () => {
  const taken: PreparedTerminal[] = [];

  function take(sessionId: string): PreparedTerminal {
    const prepared: PreparedTerminal | null = PreparedTerminal.take(sessionId);
    if (Object.isNull(prepared))
      throw new Error(`The terminal ${sessionId} isn't prepared.`);
    taken.push(prepared);
    return prepared;
  }

  function createRuntime(): FakeRuntime {
    const runtime: FakeRuntime = new FakeRuntime();
    Object.assign(runtime, { snapshot: "old", title: "bash", cwd: "/work" });
    return runtime;
  }

  afterEach(() => {
    PreparedTerminal.forgetAll();
    for (const prepared of taken.splice(0))
      prepared.connection.close();
  });

  it("has a terminal's text before its pane, and gives it with all that came since, in order, then hands everything on", async () => {
    const runtime: FakeRuntime = createRuntime();
    await PreparedTerminal.prepareAsync(runtime.context, ["unopened-1"]);
    runtime.output("unopened-1", 0, "new");
    runtime.addCommand("unopened-1", "make");
    runtime.changeCwd("unopened-1", "/tmp");
    const prepared: PreparedTerminal = take("unopened-1");
    const pane: PaneRecorder = new PaneRecorder();

    expect(prepared.isReady).toBe(true);
    await prepared.giveToAsync(pane);
    expect(pane.events).toEqual(["draw old", "title bash", "cwd /work", "follow", "write new", "command make", "cwd /tmp"]);
    runtime.output("unopened-1", 3, "er");
    runtime.record("unopened-1", 5, 1);
    runtime.exitSession("unopened-1", 0);
    runtime.restartSession("unopened-1");
    expect(pane.events.slice(7)).toEqual(["follow", "write er", "recorded", "exit", "running"]);
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: 5 }), { timeout: SpecWait.milliseconds });
  });

  it("holds what comes while the pane draws until it has drawn", async () => {
    const runtime: FakeRuntime = createRuntime();
    await PreparedTerminal.prepareAsync(runtime.context, ["unopened-1"]);
    const pane: PaneRecorder = new PaneRecorder();
    const drawn: HeldAnswer = new HeldAnswer();
    pane.drawn = drawn.promise.then(() => undefined);

    const giving: Promise<void> = take("unopened-1").giveToAsync(pane);
    runtime.output("unopened-1", 0, "new");
    expect(pane.events).toEqual(["draw old"]);
    drawn.resolve(null);
    await giving;

    expect(pane.events).toEqual(["draw old", "title bash", "cwd /work", "follow", "write new"]);
  });

  it("draws the newer text too when the terminal attaches again while the pane draws", async () => {
    const runtime: FakeRuntime = createRuntime();
    await PreparedTerminal.prepareAsync(runtime.context, ["unopened-1"]);
    const prepared: PreparedTerminal = take("unopened-1");
    const pane: PaneRecorder = new PaneRecorder();
    const drawn: HeldAnswer = new HeldAnswer();
    pane.drawn = drawn.promise.then(() => undefined);

    const giving: Promise<void> = prepared.giveToAsync(pane);
    runtime.snapshot = "newer";
    await prepared.connection.refreshAsync();
    drawn.resolve(null);
    await giving;

    expect(pane.events).toEqual(["draw old", "draw newer", "title bash", "cwd /work"]);
  });

  it("isn't ready while its text is still on its way, and its pane then draws that text itself", async () => {
    const runtime: FakeRuntime = createRuntime();
    runtime.holdAttaches();
    const preparing: Promise<void> = PreparedTerminal.prepareAsync(runtime.context, ["unopened-1"]);
    const prepared: PreparedTerminal = take("unopened-1");
    const pane: PaneRecorder = new PaneRecorder();

    expect(prepared.isReady).toBe(false);
    await prepared.giveToAsync(pane);
    runtime.releaseAttaches();
    await preparing;

    expect(pane.events).toEqual(["draw old", "title bash", "cwd /work"]);
  });

  it("tells its pane that the terminal is lost when the pane can't draw the text", async () => {
    const runtime: FakeRuntime = createRuntime();
    await PreparedTerminal.prepareAsync(runtime.context, ["unopened-1"]);
    const pane: PaneRecorder = new PaneRecorder();
    pane.drawn = Promise.reject(new Error("no canvas"));

    await expect(take("unopened-1").giveToAsync(pane)).rejects.toThrow("no canvas");

    expect(pane.events).toEqual(["draw old", "lost"]);
  });

  it("asks for the text anew rather than hold a busy terminal's output without an end", async () => {
    const runtime: FakeRuntime = createRuntime();
    await PreparedTerminal.prepareAsync(runtime.context, ["unopened-1"]);
    const data: string = "x".repeat(Resources.preparedLength + 1);
    Object.assign(runtime, { snapshot: "newest", offset: data.length });

    runtime.output("unopened-1", 0, data);
    const prepared: PreparedTerminal = take("unopened-1");
    await vi.waitFor(() => expect(prepared.isReady).toBe(true), { timeout: SpecWait.milliseconds });
    const pane: PaneRecorder = new PaneRecorder();
    await prepared.giveToAsync(pane);

    expect([runtime.attachCount, pane.events]).toEqual([2, ["draw newest", "title bash", "cwd /work"]]);
  });

  it("prepares no terminal that has a pane or is prepared already", async () => {
    const runtime: FakeRuntime = createRuntime();
    const connection: TerminalConnection = new TerminalConnection(runtime.context, "unopened-1", "p1", new PaneRecorder());
    await connection.openAsync();

    await PreparedTerminal.prepareAsync(runtime.context, ["unopened-1", "unopened-2"]);
    await PreparedTerminal.prepareAsync(runtime.context, ["unopened-2"]);
    connection.close();

    expect([PreparedTerminal.take("unopened-1"), runtime.attachCount]).toEqual([null, 2]);
  });

  it("lets a closed terminal go, one it hasn't come to yet too, and all of them once the part stops", async () => {
    const runtime: FakeRuntime = createRuntime();
    runtime.holdAttaches();
    const preparing: Promise<void> = PreparedTerminal.prepareAsync(runtime.context, ["unopened-1", "unopened-2", "unopened-3"]);
    PreparedTerminal.forget("unopened-2");
    runtime.releaseAttaches();
    await preparing;

    expect([PreparedTerminal.take("unopened-2"), TerminalConnection.isOpenFor("unopened-1"), TerminalConnection.isOpenFor("unopened-2"), TerminalConnection.isOpenFor("unopened-3")])
      .toEqual([null, true, false, true]);
    PreparedTerminal.forgetAll();
    expect([PreparedTerminal.take("unopened-1"), PreparedTerminal.take("unopened-3"), TerminalConnection.isOpenFor("unopened-1"), TerminalConnection.isOpenFor("unopened-3")])
      .toEqual([null, null, false, false]);
  });
});
