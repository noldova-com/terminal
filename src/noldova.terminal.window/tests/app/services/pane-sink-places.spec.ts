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
import { TerminalAttachment, TerminalCommandPlace, TerminalCommandRow, TerminalCommandRecorded, TerminalInputPart, TerminalInputStart, TerminalLineRange, TerminalShellKind, TerminalSize } from "@noldova/terminal.protocol";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type IDecoration, type IDecorationOptions } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandColors } from "../../../src/app/models/command-colors.ts";
import { CommandBadges } from "../../../src/app/services/command-badges.ts";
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
  public readonly badges: CommandBadges;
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
    this.badges = new CommandBadges(this.terminal, () => undefined, () => undefined);
    const outputs: PlaceOutputs = TestBed.runInInjectionContext(() => new PlaceOutputs());
    const fitter: PaneFitter = new PaneFitter(this.terminal, this.fit, () => undefined, () => true, () => null, () => true, 0);
    this.sink = new PaneSink(this.terminal, new PaneInput(this.suggestion, this.coloring), this.badges, () => pager, outputs.texts, outputs.texts, () => undefined, () => undefined,
      () => fitter.hold());
    const pager: TerminalPager = new TerminalPager(this.terminal, new TerminalConnection(new FakeRuntime().context, "s1", "p1", this.sink), size => {
      this.terminal.reset();
      this.terminal.resize(size.columns, size.rows);
      fitter.requestReport();
      fitter.fitNow();
    }, () => undefined, 1, this.coloring);
  }

  public get ownColumns(): number {
    return this.fit.proposeDimensions()?.cols ?? 0;
  }

  /** The painted text of each command, in order, read where the paint is. */
  public get paintedText(): readonly string[] {
    return this.painted.filter(t => !t.decoration.isDisposed && !t.options.marker.isDisposed).sort((a, b) => a.options.marker.line - b.options.marker.line || (a.options.x ?? 0) - (b.options.x ?? 0))
      .map(t => this.terminal.buffer.active.getLine(t.options.marker.line)?.translateToString(false, t.options.x, (t.options.x ?? 0) + (t.options.width ?? 0)) ?? String.empty);
  }

  /** How many of the commands before the last prompt still stand in the text with their start. */
  public get keptCommands(): number {
    const buffer = this.terminal.buffer.active;
    return Array.from({ length: buffer.length }, (_, row) => buffer.getLine(row)).filter(t => t?.isWrapped === false && t.translateToString(true).startsWith(PROMPT)).length - 1;
  }

  public dispose(): void {
    this.coloring.dispose();
    this.suggestion.dispose();
    this.terminal.dispose();
    this.host.remove();
  }
}

class OldOutput {
  /** What the runtime answers for a terminal of that width: its text, and the rows of its commands counted up from the cursor. */
  public static async attachAsync(columns: number, outputLines: number, command: (index: number) => string = () => COMMAND): Promise<TerminalAttachment> {
    const lines: string[] = [];
    for (let index: number = 0; index < 4; index++) {
      lines.push(PROMPT + COMMAND);
      for (let line: number = 0; line < outputLines; line++)
        lines.push(`${line} ${"output that is long enough to wrap ".repeat(line % 6)}`);
    }
    const text: string = [...lines, "Closed. This is a new shell.", `${PROMPT}git status`].join("\r\n");
    const mirror: Terminal = new Terminal({ cols: columns, rows: 24, scrollback: Resources.scrollback });
    await new Promise<void>(resolve => mirror.write(text, resolve));
    const buffer = mirror.buffer.active;
    const cursor: number = buffer.baseY + buffer.cursorY;
    const starts: readonly number[] = Array.from({ length: buffer.length }, (_, row) => row).filter(t => buffer.getLine(t)?.isWrapped === false &&
      buffer.getLine(t)?.translateToString(true).startsWith(PROMPT.slice(0, columns)) === true);
    mirror.dispose();
    const places: readonly TerminalCommandPlace[] = starts.slice(0, -1).map((row, index) =>
      new TerminalCommandPlace(index, cursor - row, true, 0, [new TerminalInputPart(0, PROMPT.length)], null, command(index)));
    return new TerminalAttachment("s1", text, String.empty, text.length, new TerminalSize(columns, 24), "zsh", null, null, null, new TerminalLineRange(0, 0),
      new TerminalInputStart(cursor - (starts.at(-1) ?? 0), PROMPT.length), [], TerminalShellKind.Zsh,
      [new TerminalCommandRow(cursor - (starts[1] ?? 0), new TerminalCommandRecorded("s1", 7, "e1", true, [], 1))], places);
  }
}

describe("PaneSink with a terminal brought back", () => {
  let pane: DrawnPane;

  beforeEach(() => {
    pane = new DrawnPane();
  });

  afterEach(() => {
    pane.dispose();
    vi.restoreAllMocks();
  });

  it.each([["the same width", 0, 12, false], ["a smaller width", 50, 12, false], ["a larger width", -25, 12, false], ["a smaller width that cuts rows from the top", 50, 2000, true]])(
    "colors its commands and nothing else in a pane of %s", async (_name, wider, outputLines, isCut) => {
      const attachment: TerminalAttachment = await OldOutput.attachAsync(pane.ownColumns + wider, outputLines);

      await pane.sink.drawAsync(attachment, false);
      await vi.waitFor(() => expect([pane.terminal.cols, pane.paintedText.at(-1)]).toEqual([pane.ownColumns, "git"]), { timeout: DrawnWait.milliseconds });

      const painted: string = pane.paintedText.join(String.empty);
      const words: string = "npm--prefix/work/a/folder/that/is/long/enough/to/wrap/around/here";
      // How many are cut hangs on the width of the font's letters.
      const { keptCommands } = pane;
      expect([keptCommands > 0, keptCommands < 4]).toEqual([true, isCut]);
      expect(painted).toBe(`${words.repeat(keptCommands)}git`);
    });

  it("colors nothing where another text stands than the command", async () => {
    const attachment: TerminalAttachment = await OldOutput.attachAsync(pane.ownColumns, 3, index => index === 1 ? COMMAND : `${COMMAND}x`);

    await pane.sink.drawAsync(attachment, false);
    await vi.waitFor(() => expect(pane.paintedText.at(-1)).toBe("git"), { timeout: DrawnWait.milliseconds });

    expect(pane.paintedText.filter(t => t === "npm")).toHaveLength(1);
  });
});
