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
    [TerminalInputEdge.Start, null, true, ["suggest startInput", "color startInput"]],
    [TerminalInputEdge.Start, new TerminalInputStart(1, 2, 13), true, ["suggest startInputAt 1 2 13", "color startInputAt 1 2 13"]],
    [TerminalInputEdge.Start, null, false, ["suggest endInput", "color endInput"]],
    [TerminalInputEdge.End, null, true, ["suggest endInput", "color endInput"]],
    [TerminalInputEdge.End, null, false, ["suggest endInput", "color endInput"]],
    [TerminalInputEdge.RightPrompt, null, true, ["suggest markRightPrompt", "color markRightPrompt"]],
    [TerminalInputEdge.Continuation, null, true, ["color continueInput"]],
    [TerminalInputEdge.Continuation, null, false, []]
  ])("passes the mark %s with the start %o on, the live screen shown: %s", (edge, start, isLive, calls) => {
    harness.input.mark(edge, start, isLive);

    expect(harness.calls).toEqual(calls);
  });

  it("ends the line an attach gives no start for, and starts one it gives", () => {
    harness.input.startAt(null);
    harness.input.startAt(new TerminalInputStart(0, 4));

    expect(harness.calls).toEqual(["suggest endInput", "color endInput", "suggest startInputAt 0 4 ", "color startInputAt 0 4 "]);
  });
});
