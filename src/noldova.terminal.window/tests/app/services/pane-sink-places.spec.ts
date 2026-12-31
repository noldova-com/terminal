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
import { TerminalAttachment, TerminalInputStart, TerminalLineRange, TerminalShellKind, TerminalSize } from "@noldova/terminal.protocol";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type IDecoration, type IDecorationOptions } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandColors } from "../../../src/app/models/command-colors.ts";
import { CommandColoring } from "../../../src/app/services/command-coloring.ts";
import { CommandSuggestion } from "../../../src/app/services/command-suggestion.ts";
import { PaneFitter } from "../../../src/app/services/pane-fitter.ts";
import { PaneInput } from "../../../src/app/services/pane-input.ts";
import { PaneSink } from "../../../src/app/services/pane-sink.ts";
import { TerminalConnection } from "../../../src/app/services/terminal-connection.ts";
import { TerminalPager } from "../../../src/app/services/terminal-pager.ts";
import { Resources } from "../../../src/resources.ts";
import { DrawnWait } from "../../fixtures/drawn-wait.fixture.ts";
import { FakeRuntime } from "../../fixtures/fake-runtime.fixture.ts";

const PROMPT: string = "user@machine folder-with-a-name % ";
const COMMAND: string = "npm --prefix /work/a/folder/that/is/long/enough/to/wrap/around/here start";

@Directive()
class PlaceOutputs {
  public readonly texts: OutputEmitterRef<string> = output<string>();
}

type Painted = { readonly options: IDecorationOptions; readonly decoration: IDecoration };

/** A pane as the app makes it, whose frame with the new size comes before xterm read the text. */
class DrawnPane {
  private readonly host: HTMLElement = document.createElement("div");
  private readonly fit: FitAddon = new FitAddon();
  private readonly suggestion: CommandSuggestion;
  private readonly painted: Painted[] = [];

  public readonly terminal: Terminal = new Terminal({ allowProposedApi: true, scrollback: Resources.scrollback });
  public readonly coloring: CommandColoring;
  public readonly sink: PaneSink;

  public constructor() {
    this.host.style.width = "40rem";
    this.host.style.height = "20rem";
    document.body.append(this.host);
    this.terminal.loadAddon(this.fit);
    this.terminal.open(this.host);
    const register = this.terminal.registerDecoration.bind(this.terminal);
    vi.spyOn(this.terminal, "registerDecoration").mockImplementation(options => {
      const decoration: IDecoration | undefined = register(options);
      if (!Object.isUndefined(decoration) && !Object.isUndefined(options.foregroundColor))
        this.painted.push({ options, decoration });
      return decoration;
    });
    this.coloring = new CommandColoring(this.terminal, () => undefined);
    this.coloring.setColors(new CommandColors({ Command: "#ff0000", Option: "#00ff00", Path: "#0000ff" }));
    this.coloring.enable(true);
    this.suggestion = new CommandSuggestion(this.terminal);
    const outputs: PlaceOutputs = TestBed.runInInjectionContext(() => new PlaceOutputs());
    const fitter: PaneFitter = new PaneFitter(this.terminal, this.fit, () => undefined, () => true, () => null, () => true);
    this.sink = new PaneSink(this.terminal, new PaneInput(this.suggestion, this.coloring), () => pager, outputs.texts, outputs.texts, () => undefined, () => undefined,
      () => fitter.hold());
    const pager: TerminalPager = new TerminalPager(this.terminal, new TerminalConnection(new FakeRuntime().context, "s1", "p1", this.sink), size => {
      this.terminal.reset();
      this.terminal.resize(size.columns, size.rows);
      fitter.requestReport();
    }, () => undefined, 1);
  }

  public get ownColumns(): number {
    return this.fit.proposeDimensions()?.cols ?? 0;
  }

  /** The painted text of each command, in order, read where the paint is. */
  public get paintedText(): readonly string[] {
    return this.painted.filter(t => !t.decoration.isDisposed && !t.options.marker.isDisposed).sort((a, b) => a.options.marker.line - b.options.marker.line || (a.options.x ?? 0) - (b.options.x ?? 0))
      .map(t => this.terminal.buffer.active.getLine(t.options.marker.line)?.translateToString(false, t.options.x, (t.options.x ?? 0) + (t.options.width ?? 0)) ?? String.empty);
  }

  public dispose(): void {
    this.coloring.dispose();
    this.suggestion.dispose();
    this.terminal.dispose();
    this.host.remove();
  }
}

describe("PaneSink with a terminal that is drawn anew", () => {
  let pane: DrawnPane;

  beforeEach(() => {
    // The frame with the pane's own size comes before xterm reads the text.
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
      callback(0);
      return 0;
    });
    pane = new DrawnPane();
  });

  afterEach(() => {
    pane.dispose();
    vi.restoreAllMocks();
  });

  it.each([["the same width", 0], ["a smaller width", 50], ["a larger width", -25]])("colors the line at the prompt and nothing else in a pane of %s", async (_name, wider) => {
    const columns: number = pane.ownColumns + wider;
    const output: string = Array.from({ length: 40 }, (_, line) => `${line} ${"output that is long enough to wrap ".repeat(line % 6)}`).join("\r\n");
    const text: string = `${output}\r\n${PROMPT}${COMMAND}`;
    const attachment: TerminalAttachment = new TerminalAttachment("s1", text, String.empty, text.length, new TerminalSize(columns, 24), "zsh", null, null, null,
      new TerminalLineRange(0, 0), new TerminalInputStart(Math.ceil((PROMPT.length + COMMAND.length) / columns) - 1, PROMPT.length), [], TerminalShellKind.Zsh);

    await pane.sink.drawAsync(attachment, false, String.empty, () => undefined);

    // xterm leaves the line with the cursor as it is wrapped until the shell draws it again, so a part of it can be cut off.
    await vi.waitFor(() => expect([pane.terminal.cols, pane.paintedText[0], pane.paintedText.filter(t => !COMMAND.includes(t))]).toEqual([pane.ownColumns, "npm", []]),
      { timeout: DrawnWait.milliseconds });
  });
});
