/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Directive, output, type OutputEmitterRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import "@noldova/context.core";
import { EndedBy, TerminalAttachment, TerminalExit, TerminalInputEdge, TerminalInputStart, TerminalLineRange, TerminalShellKind,
  TerminalSize } from "@noldova/terminal.protocol";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandColoring } from "../../../src/app/services/command-coloring.ts";
import { CommandSuggestion } from "../../../src/app/services/command-suggestion.ts";
import { PaneInput } from "../../../src/app/services/pane-input.ts";
import { PaneSink } from "../../../src/app/services/pane-sink.ts";
import { TerminalConnection } from "../../../src/app/services/terminal-connection.ts";
import { TerminalPager } from "../../../src/app/services/terminal-pager.ts";
import { Resources } from "../../../src/resources.ts";
import { FakeRuntime } from "../../fixtures/fake-runtime.fixture.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

@Directive()
class SinkOutputs {
  public readonly titles: OutputEmitterRef<string> = output<string>();
  public readonly folders: OutputEmitterRef<string> = output<string>();
}

class SinkHarness {
  private readonly terminal: Terminal = new Terminal();
  private readonly suggestion: CommandSuggestion = new CommandSuggestion(this.terminal);
  private readonly coloring: CommandColoring = new CommandColoring(this.terminal, () => undefined);

  public readonly calls: string[] = [];
  public readonly input: PaneInput = new PaneInput(this.suggestion, this.coloring);
  public readonly pager: TerminalPager;
  public readonly sink: PaneSink;

  public constructor() {
    const outputs: SinkOutputs = TestBed.runInInjectionContext(() => new SinkOutputs());
    outputs.titles.subscribe(t => this.calls.push(`title ${t}`));
    outputs.folders.subscribe(t => this.calls.push(`folder ${t}`));
    this.sink = new PaneSink(this.terminal, this.input, () => this.pager, outputs.titles, outputs.folders, t => this.calls.push(`end ${t}`),
      () => this.calls.push("run"), () => {
        this.calls.push("hold");
        return () => this.calls.push("release");
      });
    this.pager = new TerminalPager(this.terminal, new TerminalConnection(new FakeRuntime().context, "s1", "p1", this.sink), () => undefined, () => undefined, 1);
  }

  public dispose(): void {
    this.suggestion.dispose();
    this.coloring.dispose();
    this.terminal.dispose();
  }
}

describe("PaneSink", () => {
  let harness: SinkHarness;

  beforeEach(() => {
    harness = new SinkHarness();
  });

  afterEach(() => {
    harness.dispose();
    vi.restoreAllMocks();
  });

  it("draws an attach first, then takes over its shell and commands, and starts the line once the screen is parsed", async () => {
    const start: TerminalInputStart = new TerminalInputStart(0, 2);
    const attachment: TerminalAttachment = new TerminalAttachment("s1", "$ ", String.empty, 2, new TerminalSize(80, 24), "bash", null, null, null,
      new TerminalLineRange(0, 0), start, ["ls"], TerminalShellKind.Bash);
    vi.spyOn(harness.pager, "drawAsync").mockImplementation(async t => {
      harness.calls.push(`draw ${t.snapshot}`);
    });
    vi.spyOn(harness.input, "follow").mockImplementation(t => {
      harness.calls.push(`follow ${t.shellKind}`);
    });
    vi.spyOn(harness.input, "startAt").mockImplementation(t => {
      harness.calls.push(`start ${t?.column}`);
    });

    await harness.sink.drawAsync(attachment, true, "late", t => harness.calls.push(`take ${t.join()}`));
    expect(harness.pager.drawAsync).toHaveBeenCalledWith(attachment, true, "late");
    const drawn: readonly string[] = [...harness.calls];
    await vi.waitFor(() => expect(harness.calls).toHaveLength(6), { timeout: SpecWait.milliseconds });

    expect([drawn, harness.calls.slice(4)]).toEqual([["hold", "draw $ ", `follow ${TerminalShellKind.Bash}`, "take ls"], ["start 2", "release"]]);
  });

  it("lets the pane take its size again when an attach can't be drawn", async () => {
    vi.spyOn(harness.pager, "drawAsync").mockRejectedValue(new Error("lost"));

    await expect(harness.sink.drawAsync(new TerminalAttachment("s1", "$ ", String.empty, 2, new TerminalSize(80, 24), "bash", null, null, null,
      new TerminalLineRange(0, 0), null, [], TerminalShellKind.Bash), false, String.empty, t => harness.calls.push(`take ${t.join()}`))).rejects.toThrow("lost");

    expect(harness.calls).toEqual(["hold", "release"]);
  });

  it("asks the pane's input for what takes an attach's commands over", () => {
    const take = (): void => undefined;
    vi.spyOn(harness.input, "expectCommands").mockReturnValue(take);

    expect(harness.sink.expectCommands()).toBe(take);
  });

  it("passes output, stored lines, commands and marks on, a mark with whether the live screen shows", () => {
    const written = (): void => undefined;
    const stored: TerminalLineRange = new TerminalLineRange(0, 5);
    const write = vi.spyOn(harness.pager, "write").mockImplementation(() => undefined);
    const follow = vi.spyOn(harness.pager, "follow").mockImplementation(() => undefined);
    const remember = vi.spyOn(harness.input, "remember").mockImplementation(() => undefined);
    const mark = vi.spyOn(harness.input, "mark").mockImplementation(() => undefined);
    harness.sink.write("ls", written);
    harness.sink.follow(stored);
    harness.sink.addCommand("git status");
    harness.sink.markInput(TerminalInputEdge.Start, null);
    vi.spyOn(harness.pager, "isLive", "get").mockReturnValue(false);
    harness.sink.markInput(TerminalInputEdge.End, null);

    expect([write.mock.calls, follow.mock.calls, remember.mock.calls]).toEqual([[["ls", written]], [[stored]], [["git status"]]]);
    expect(mark.mock.calls).toEqual([[TerminalInputEdge.Start, null, true], [TerminalInputEdge.End, null, false]]);
  });

  it("passes the title on, cut to the tab's length, and the folder", () => {
    harness.sink.showTitle("t".repeat(Resources.maximumTitleLength + 1));
    harness.sink.showCwd("/work");

    expect(harness.calls).toEqual([`title ${"t".repeat(Resources.maximumTitleLength)}`, "folder /work"]);
  });

  it("says how the shell ended, that it runs again, and that its session is gone", () => {
    harness.sink.showExit(new TerminalExit(3, EndedBy.Exit));
    harness.sink.showRunning();
    harness.sink.showLost();

    expect(harness.calls).toEqual(["end The shell exited with code 3.", "run", "end The terminal was closed."]);
  });
});
