/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { TerminalInputEdge, TerminalInputStart } from "@noldova/terminal.protocol";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandColoring } from "../../../src/app/services/command-coloring.ts";
import { CommandSuggestion } from "../../../src/app/services/command-suggestion.ts";
import { PaneInput } from "../../../src/app/services/pane-input.ts";

class InputHarness {
  private readonly terminal: Terminal = new Terminal();
  private readonly suggestion: CommandSuggestion = new CommandSuggestion(this.terminal);
  private readonly coloring: CommandColoring = new CommandColoring(this.terminal, () => undefined);

  public readonly input: PaneInput = new PaneInput(this.suggestion, this.coloring);
  public readonly calls: string[] = [];

  public constructor() {
    for (const name of ["startInput", "startInputAt", "markRightPrompt", "endInput"] as const) {
      vi.spyOn(this.suggestion, name).mockImplementation((...values: unknown[]) => this.note("suggest", name, values));
      vi.spyOn(this.coloring, name).mockImplementation((...values: unknown[]) => this.note("color", name, values));
    }
    vi.spyOn(this.coloring, "continueInput").mockImplementation(() => this.note("color", "continueInput", []));
  }

  public dispose(): void {
    this.suggestion.dispose();
    this.coloring.dispose();
    this.terminal.dispose();
  }

  private note(part: string, name: string, values: readonly unknown[]): void {
    this.calls.push([part, name, ...values].join(" "));
  }
}

class MarkCase {
  public readonly mark: string;
  public readonly edge: TerminalInputEdge;
  public readonly start: TerminalInputStart | null;
  public readonly isLive: boolean;
  public readonly calls: readonly string[];

  public constructor(mark: string, edge: TerminalInputEdge, isLive: boolean, calls: readonly string[], start: TerminalInputStart | null = null) {
    this.mark = mark;
    this.edge = edge;
    this.start = start;
    this.isLive = isLive;
    this.calls = calls;
  }
}

describe("PaneInput", () => {
  let harness: InputHarness;

  beforeEach(() => {
    harness = new InputHarness();
  });

  afterEach(() => {
    harness.dispose();
    vi.restoreAllMocks();
  });

  it.each([
    new MarkCase("starts the line at a start mark on the live screen", TerminalInputEdge.Start, true, ["suggest startInput", "color startInput"]),
    new MarkCase("starts the line where a start mark says", TerminalInputEdge.Start, true, ["suggest startInputAt 1 2 13", "color startInputAt 1 2 13"],
      new TerminalInputStart(1, 2, 13)),
    new MarkCase("ends the line at a start mark over stored pages", TerminalInputEdge.Start, false, ["suggest endInput", "color endInput"]),
    new MarkCase("ends the line at an end mark on the live screen", TerminalInputEdge.End, true, ["suggest endInput", "color endInput"]),
    new MarkCase("ends the line at an end mark over stored pages", TerminalInputEdge.End, false, ["suggest endInput", "color endInput"]),
    new MarkCase("passes a right prompt's mark on", TerminalInputEdge.RightPrompt, true, ["suggest markRightPrompt", "color markRightPrompt"]),
    new MarkCase("goes on with the colors at a continuation mark on the live screen", TerminalInputEdge.Continuation, true, ["color continueInput"]),
    new MarkCase("does nothing at a continuation mark over stored pages", TerminalInputEdge.Continuation, false, [])
  ])("$mark", ({ edge, start, isLive, calls }) => {
    harness.input.mark(edge, start, isLive);

    expect(harness.calls).toEqual(calls);
  });

  it("ends the line an attach gives no start for, and starts one it gives", () => {
    harness.input.startAt(null);
    harness.input.startAt(new TerminalInputStart(0, 4));

    expect(harness.calls).toEqual(["suggest endInput", "color endInput", "suggest startInputAt 0 4 ", "color startInputAt 0 4 "]);
  });
});
