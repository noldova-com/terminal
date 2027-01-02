/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it, vi } from "vitest";

import { MarkKind } from "../../src/enums/mark-kind.ts";
import { ShellMark } from "../../src/models/shell-mark.ts";
import type { TrackedCommand } from "../../src/models/tracked-command.ts";
import { CommandTracker } from "../../src/services/command-tracker.ts";

class TrackedText {
  private readonly text: string;

  public constructor(text: string = String.empty) {
    this.text = text;
  }

  public track(...marks: readonly ShellMark[]): CommandTracker {
    const tracker: CommandTracker = new CommandTracker((start, end) => this.text.slice(start, end));
    for (const mark of marks)
      tracker.apply(mark);
    return tracker;
  }
}

class PromptCycle {
  private readonly tracker: CommandTracker;

  public constructor(tracker: CommandTracker) {
    this.tracker = tracker;
  }

  public drawPrompt(offset: number): void {
    this.tracker.apply(new ShellMark(MarkKind.PromptStart, null, offset));
    this.tracker.apply(new ShellMark(MarkKind.PromptEnd, null, offset + 8));
  }

  public runCommand(offset: number): void {
    this.tracker.apply(new ShellMark(MarkKind.OutputStart, null, offset));
    this.tracker.apply(new ShellMark(MarkKind.CommandEnd, "0", offset + 10));
  }
}

class NewPromptCase {
  public readonly description: string;
  public readonly text: string;
  public readonly between: readonly ShellMark[];

  public constructor(description: string, text: string, between: readonly ShellMark[]) {
    this.description = description;
    this.text = text;
    this.between = between;
  }
}

const PROMPT: string = "~/work$ ";

describe("CommandTracker", () => {
  it("knows nothing before the first mark", () => {
    const tracker: CommandTracker = new TrackedText().track();

    assert.equal(tracker.hasMarks, false);
    assert.equal(tracker.isAtPrompt, false);
    assert.equal(tracker.promptEndOffset, null);
    assert.equal(tracker.promptIdentity, null);
    assert.equal(tracker.runningCommand, null);
    assert.equal(tracker.lastCommand, null);
  });

  it("draws a prompt from a command's end or a prompt's start until the prompt's end, and not once a command starts", () => {
    const tracker: CommandTracker = new TrackedText().track();
    const drawing: boolean[] = [tracker.isDrawingPrompt];
    for (const kind of [MarkKind.PromptStart, MarkKind.PromptEnd, MarkKind.OutputStart, MarkKind.CommandEnd, MarkKind.Property, MarkKind.PromptStart,
      MarkKind.PromptEnd, MarkKind.CommandEnd, MarkKind.OutputStart]) {
      tracker.apply(new ShellMark(kind, kind === MarkKind.CommandEnd ? "0" : null, drawing.length));
      drawing.push(tracker.isDrawingPrompt);
    }

    assert.deepEqual(drawing, [false, true, false, false, true, true, true, false, true, false]);
  });

  it("knows the integration loaded from its loaded mark, which counts as no shell mark", () => {
    const before: CommandTracker = new TrackedText().track();
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Loaded, null, 0));

    assert.deepEqual([before.isLoaded, tracker.isLoaded, tracker.hasMarks, tracker.isAtPrompt], [false, true, false, false]);
  });

  it("waits for a line before its first mark until one is sent, and after it while it waits at the prompt", () => {
    const tracker: CommandTracker = new TrackedText().track();
    const cycle: PromptCycle = new PromptCycle(tracker);

    const waits: boolean[] = [tracker.isWaitingForLine];
    tracker.enterLine();
    waits.push(tracker.isWaitingForLine);
    cycle.drawPrompt(0);
    waits.push(tracker.isWaitingForLine);
    cycle.runCommand(10);
    cycle.drawPrompt(20);
    waits.push(tracker.isWaitingForLine);

    assert.deepEqual(waits, [true, false, false, true]);
  });

  it("waits for a line only once every line sent ahead had its prompt, whether the first prompt came before them or after", () => {
    for (const hasPrompt of [true, false]) {
      const tracker: CommandTracker = new TrackedText().track();
      const cycle: PromptCycle = new PromptCycle(tracker);
      if (hasPrompt)
        cycle.drawPrompt(0);
      for (let lines = 0; lines < 3; lines++)
        tracker.enterLine();
      if (!hasPrompt)
        cycle.drawPrompt(0);

      const waits: boolean[] = [];
      for (let offset = 10; offset < 70; offset += 20) {
        waits.push(tracker.isWaitingForLine);
        cycle.runCommand(offset);
        cycle.drawPrompt(offset + 10);
      }

      assert.deepEqual([...waits, tracker.isWaitingForLine], [false, false, false, true]);
    }
  });

  it("takes the lines sent while a program ran as the program's once a prompt has stood for 10 seconds, but never one entered at the prompt", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    try {
      const tracker: CommandTracker = new TrackedText().track();
      const cycle: PromptCycle = new PromptCycle(tracker);
      cycle.drawPrompt(0);
      tracker.enterLine();
      tracker.apply(new ShellMark(MarkKind.OutputStart, null, 10));
      for (let lines = 0; lines < 5; lines++)
        tracker.enterLine();
      tracker.apply(new ShellMark(MarkKind.CommandEnd, "0", 20));
      cycle.drawPrompt(20);

      const waits: boolean[] = [];
      for (const time of [10_999, 11_000]) {
        now.mockReturnValue(time);
        waits.push(tracker.isWaitingForLine);
      }
      tracker.enterLine();
      now.mockReturnValue(60_000);
      waits.push(tracker.isWaitingForLine);
      cycle.runCommand(30);
      cycle.drawPrompt(40);

      assert.deepEqual([...waits, tracker.isWaitingForLine], [false, true, false, true]);
    }
    finally {
      now.mockRestore();
    }
  });

  it("stops waiting at the prompt once a line is entered there, until the next prompt ends, which keeps a line typed ahead of it", () => {
    const tracker: CommandTracker = new TrackedText().track();
    const cycle: PromptCycle = new PromptCycle(tracker);
    tracker.enterLine();
    cycle.drawPrompt(0);
    const typedFirst: boolean = tracker.isWaitingAtPrompt;
    cycle.runCommand(10);
    cycle.drawPrompt(20);
    const waiting: boolean = tracker.isWaitingAtPrompt;
    tracker.enterLine();
    const entered: readonly boolean[] = [tracker.isAtPrompt, tracker.isWaitingAtPrompt];
    tracker.apply(new ShellMark(MarkKind.OutputStart, null, 30));
    tracker.enterLine();
    tracker.apply(new ShellMark(MarkKind.CommandEnd, "0", 40));
    cycle.drawPrompt(40);
    const typedDuringCommand: boolean = tracker.isWaitingAtPrompt;
    cycle.runCommand(50);
    cycle.drawPrompt(60);

    assert.deepEqual([typedFirst, waiting, entered, typedDuringCommand, tracker.isWaitingAtPrompt], [false, true, [true, false], false, true]);
  });

  it("keeps a second line entered at the prompt before its first's command starts for the next prompt", () => {
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.PromptStart, null, 0), new ShellMark(MarkKind.PromptEnd, null, 8));
    tracker.enterLine();
    tracker.enterLine();
    tracker.apply(new ShellMark(MarkKind.OutputStart, null, 10));
    tracker.apply(new ShellMark(MarkKind.CommandEnd, "0", 20));
    tracker.apply(new ShellMark(MarkKind.PromptStart, null, 20));
    tracker.apply(new ShellMark(MarkKind.PromptEnd, null, 28));

    assert.equal(tracker.isWaitingAtPrompt, false);
  });

  it("follows a prompt, a command's output and its end, with the folder it ended in", () => {
    const tracker: CommandTracker = new TrackedText().track(
      new ShellMark(MarkKind.Property, "Cwd=/work", 5),
      new ShellMark(MarkKind.PromptStart, null, 10),
      new ShellMark(MarkKind.PromptEnd, null, 20));

    assert.equal(tracker.hasMarks, true);
    assert.equal(tracker.isAtPrompt, true);
    assert.equal(tracker.promptEndOffset, 20);
    assert.equal(tracker.promptIdentity, 20);
    assert.equal(tracker.cwd, "/work");

    tracker.apply(new ShellMark(MarkKind.OutputStart, null, 30));
    assert.equal(tracker.promptEndOffset, null);
    assert.equal(tracker.promptIdentity, null);
    assert.equal(tracker.runningCommand?.outputStart, 30);
    assert.equal(tracker.runningCommand?.hasEnded, false);

    tracker.apply(new ShellMark(MarkKind.Property, "Path=/work/.venv/bin:/usr/bin", 85));
    tracker.apply(new ShellMark(MarkKind.Property, "Cwd=/work/src", 90));
    assert.deepEqual([tracker.path, tracker.cwd], ["/work/.venv/bin:/usr/bin", "/work/src"]);
    tracker.apply(new ShellMark(MarkKind.CommandEnd, "2", 100));
    const command: TrackedCommand | null = tracker.lastCommand;

    assert.equal(tracker.runningCommand, null);
    assert.equal(tracker.isAtPrompt, false);
    assert.deepEqual(
      [command?.outputStart, command?.hasOutputStart, command?.outputEnd, command?.exitCode, command?.cwd, command?.hasEnded],
      [30, true, 100, 2, "/work/src", true]);
  });

  it("knows whether the shell's hidden completion binding is in place from the last prompt that said so, and not before", () => {
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Property, "Cwd=/work", 5));
    const before: boolean = tracker.hasOptionsBinding;
    tracker.apply(new ShellMark(MarkKind.Property, "Options=1", 10));
    const bound: boolean = tracker.hasOptionsBinding;
    tracker.apply(new ShellMark(MarkKind.Options, "--all", 12, ["--all"]));
    const answered: boolean = tracker.hasOptionsBinding;
    tracker.apply(new ShellMark(MarkKind.Property, "Options=0", 15));

    assert.deepEqual([before, bound, answered, tracker.hasOptionsBinding, tracker.isAtPrompt], [false, true, true, false, false]);
  });

  it("knows whether the shell's hidden folder binding is in place from the last prompt that said so, and not before", () => {
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Property, "Cwd=/work", 5));
    const before: boolean = tracker.hasFolderBinding;
    tracker.apply(new ShellMark(MarkKind.Property, "FolderKeys=1", 10));
    const bound: boolean = tracker.hasFolderBinding;
    tracker.apply(new ShellMark(MarkKind.Property, "Options=0", 12));
    const kept: boolean = tracker.hasFolderBinding;
    tracker.apply(new ShellMark(MarkKind.Property, "FolderKeys=0", 15));

    assert.deepEqual([before, bound, kept, tracker.hasFolderBinding, tracker.hasOptionsBinding], [false, true, true, false, false]);
  });

  it("keeps the names a shell reports apart by spaces, none for an empty list, and forgets them at a reset, which it tells from none reported yet", () => {
    const unreported: boolean = new CommandTracker(() => String.empty).isNamesReset;
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Property, "Names=ll  gs __git_ps1 ", 5));
    const reported: readonly string[] = [...tracker.names ?? []];
    tracker.apply(new ShellMark(MarkKind.Property, "Names=", 10));
    const emptied: readonly string[] = [...tracker.names ?? ["unset"]];
    tracker.apply(new ShellMark(MarkKind.Property, "Names", 15));
    const forgotten: ReadonlySet<string> | null = tracker.names;
    const reset: boolean = tracker.isNamesReset;
    tracker.apply(new ShellMark(MarkKind.Property, "Names=ll", 20));

    assert.deepEqual([reported, emptied, forgotten, tracker.path], [["ll", "gs", "__git_ps1"], [], null, null]);
    assert.deepEqual([unreported, reset, tracker.isNamesReset, [...tracker.names ?? []]], [false, true, false, ["ll"]]);
  });

  it("keeps the builtins a shell reports apart from its names, so a names reset leaves them, and forgets them at their own reset", () => {
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Property, "Builtins=cd if  export", 5));
    tracker.apply(new ShellMark(MarkKind.Property, "Names", 10));
    const kept: readonly string[] = [...tracker.builtins ?? []];
    tracker.apply(new ShellMark(MarkKind.Property, "Builtins", 15));

    assert.deepEqual([kept, tracker.builtins, tracker.names], [["cd", "if", "export"], null, null]);
  });

  it("keeps an empty PATH a shell reports, and forgets its PATH at a reset, back to none, until the next PATH it reports", () => {
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Property, "Path=/usr/bin", 5));
    const reported: readonly (string | boolean | null)[] = [tracker.path, tracker.isPathReset];
    tracker.apply(new ShellMark(MarkKind.Property, "Path=", 10));
    const emptied: string | null = tracker.path;
    tracker.apply(new ShellMark(MarkKind.Property, "Path", 15));
    const reset: readonly (string | boolean | null)[] = [tracker.path, tracker.isPathReset, tracker.cwd];
    tracker.apply(new ShellMark(MarkKind.Property, "Path=/bin", 20));

    assert.deepEqual([...reported, emptied, ...reset, tracker.path, tracker.isPathReset], ["/usr/bin", false, String.empty, null, true, null, "/bin", false]);
  });

  it("keeps the temporary folder Git Bash reports for its /tmp apart from its PATH, and forgets it at a reset", () => {
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Property, "Temp=C:\\Users\\a\\tmp", 5));
    const reported: readonly (string | boolean | null)[] = [tracker.temporaryFolder, tracker.path, tracker.isPathReset];
    tracker.apply(new ShellMark(MarkKind.Property, "Temp", 10));

    assert.deepEqual([...reported, tracker.temporaryFolder], ["C:\\Users\\a\\tmp", null, false, null]);
  });

  it("keeps the home a WSL shell reports apart from its folder, and forgets it at a reset", () => {
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Property, "Home=/home/a", 5));
    const reported: readonly (string | null)[] = [tracker.home, tracker.cwd, tracker.temporaryFolder];
    tracker.apply(new ShellMark(MarkKind.Property, "Home", 10));

    assert.deepEqual([...reported, tracker.home], ["/home/a", null, null, null]);
  });

  it("keeps the PSModulePath PowerShell reports apart from its PATH, forgets it at a reset, which it marks, and takes the next one again", () => {
    const tracker: CommandTracker = new TrackedText().track(new ShellMark(MarkKind.Property, "ModulePath=C:\\Modules", 5));
    const reported: readonly (string | boolean | null)[] = [tracker.modulePath, tracker.path, tracker.isModulePathReset];
    tracker.apply(new ShellMark(MarkKind.Property, "ModulePath", 10));
    const reset: readonly (string | boolean | null)[] = [tracker.modulePath, tracker.isModulePathReset, tracker.isPathReset];
    tracker.apply(new ShellMark(MarkKind.Property, "ModulePath=C:\\Mine", 15));

    assert.deepEqual([...reported, ...reset, tracker.modulePath, tracker.isModulePathReset], ["C:\\Modules", null, false, null, true, false, "C:\\Mine", false]);
  });

  it("counts each prompt the shell starts, a redraw's start too", () => {
    const tracker: CommandTracker = new TrackedText().track();
    const before: number = tracker.prompts;
    tracker.apply(new ShellMark(MarkKind.PromptStart, null, 0));
    tracker.apply(new ShellMark(MarkKind.PromptEnd, null, 2));
    tracker.apply(new ShellMark(MarkKind.PromptStart, null, 4));

    assert.deepEqual([before, tracker.prompts], [0, 2]);
  });

  it("starts a command's output at the prompt's end when the shell gives no output mark", () => {
    const command: TrackedCommand | null = new TrackedText().track(
      new ShellMark(MarkKind.PromptEnd, null, 20),
      new ShellMark(MarkKind.CommandEnd, "-1073741510", 70)).lastCommand;

    assert.deepEqual([command?.outputStart, command?.hasOutputStart, command?.exitCode], [20, false, -1_073_741_510]);
  });

  it("starts it at the end mark when no prompt came first", () => {
    assert.equal(new TrackedText().track(new ShellMark(MarkKind.CommandEnd, "0", 70)).lastCommand?.outputStart, 70);
  });

  for (const value of [null, String.empty, "x", "1.5", "12345678901"])
    it(`has no exit code for the end value ${JSON.stringify(value)}`, () => {
      assert.equal(new TrackedText().track(new ShellMark(MarkKind.CommandEnd, value, 70)).lastCommand?.exitCode, null);
    });

  for (const value of [null, "Title=x"])
    it(`ignores the property ${JSON.stringify(value)}`, () => {
      assert.equal(new TrackedText().track(new ShellMark(MarkKind.Property, value, 5)).cwd, null);
    });

  for (const hasStart of [true, false])
    describe(`when a prompt is drawn again ${hasStart ? "whole" : "without its start mark"}`, () => {
      const end: number = PROMPT.length;

      function drawFirst(): CommandTracker {
        return new TrackedText(`${PROMPT}${`\n${PROMPT}`.repeat(3)}`).track(new ShellMark(MarkKind.PromptStart, null, 0), new ShellMark(MarkKind.PromptEnd, null, end));
      }

      function drawAgain(tracker: CommandTracker, drawing: number, whileDrawing: () => void = () => undefined): void {
        if (hasStart)
          tracker.apply(new ShellMark(MarkKind.PromptStart, null, drawing * (end + 1) - 1));
        whileDrawing();
        tracker.apply(new ShellMark(MarkKind.PromptEnd, null, (drawing + 1) * (end + 1) - 1));
      }

      function runCommand(tracker: CommandTracker): void {
        tracker.apply(new ShellMark(MarkKind.OutputStart, null, 100));
        tracker.apply(new ShellMark(MarkKind.CommandEnd, "0", 110));
        tracker.apply(new ShellMark(MarkKind.PromptStart, null, 110));
        tracker.apply(new ShellMark(MarkKind.PromptEnd, null, 120));
      }

      it("still waits for the command of a line entered before, with lines queued behind it or none", () => {
        for (const queued of [0, 2]) {
          const tracker: CommandTracker = drawFirst();
          for (let lines: number = 0; lines <= queued; lines++)
            tracker.enterLine();

          const waits: boolean[] = [tracker.isWaitingForLine];
          for (const drawing of [1, 2]) {
            drawAgain(tracker, drawing);
            waits.push(tracker.isWaitingForLine);
          }
          assert.deepEqual([waits, tracker.promptIdentity], [[false, false, false], end]);

          const later: boolean[] = [];
          for (let commands: number = 0; commands <= queued; commands++) {
            runCommand(tracker);
            later.push(tracker.isWaitingForLine);
          }
          assert.deepEqual(later, [...new Array<boolean>(queued).fill(false), true]);
        }
      });

      it("counts the 10 seconds of lines sent ahead from its first drawing, and none of them again after that", () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
        try {
          const tracker: CommandTracker = new TrackedText(`${PROMPT}${`\n${PROMPT}`.repeat(3)}`).track();
          for (let lines: number = 0; lines < 3; lines++)
            tracker.enterLine();
          tracker.apply(new ShellMark(MarkKind.PromptStart, null, 0));
          tracker.apply(new ShellMark(MarkKind.PromptEnd, null, end));

          const waits: boolean[] = [];
          for (const [drawing, time] of [[1, 10_999], [2, 11_000], [3, 30_000]] as const) {
            now.mockReturnValue(time);
            drawAgain(tracker, drawing);
            waits.push(tracker.isWaitingForLine);
          }

          assert.deepEqual(waits, [false, true, true]);
        }
        finally {
          now.mockRestore();
        }
      });

      it("waits for the command of a line entered while it was drawn, and for no other", () => {
        const tracker: CommandTracker = drawFirst();
        drawAgain(tracker, 1, () => tracker.enterLine());
        const pending: boolean = tracker.isWaitingForLine;
        runCommand(tracker);

        assert.deepEqual([pending, tracker.isWaitingForLine], [false, true]);
      });
    });

  for (const redrawsWhole of [false, true])
    it(`counts a line entered while a prompt was first drawn no more once 10 seconds passed, when its last line is drawn again${redrawsWhole ? " after a whole redraw with a line of its own" : ""}`, () => {
      const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
      try {
        const end: number = PROMPT.length;
        const tracker: CommandTracker = new TrackedText(`${PROMPT}${`\n${PROMPT}`.repeat(3)}`).track(new ShellMark(MarkKind.PromptStart, null, 0));
        tracker.enterLine();
        tracker.apply(new ShellMark(MarkKind.PromptEnd, null, end));
        let drawing: number = 1;
        if (redrawsWhole) {
          tracker.apply(new ShellMark(MarkKind.PromptStart, null, end));
          tracker.enterLine();
          tracker.apply(new ShellMark(MarkKind.PromptEnd, null, ++drawing * (end + 1) - 1));
        }

        const waits: boolean[] = [tracker.isWaitingForLine];
        now.mockReturnValue(11_000);
        waits.push(tracker.isWaitingForLine);
        tracker.apply(new ShellMark(MarkKind.PromptEnd, null, ++drawing * (end + 1) - 1));
        waits.push(tracker.isWaitingForLine);
        now.mockReturnValue(30_000);
        waits.push(tracker.isWaitingForLine);
        tracker.enterLine();
        waits.push(tracker.isWaitingForLine);

        assert.deepEqual(waits, [false, true, true, true, false]);
      }
      finally {
        now.mockRestore();
      }
    });

  it("keeps a prompt drawn again whole, and starts the person's line after the new drawing", () => {
    const end: number = PROMPT.length;
    const tracker: CommandTracker = new TrackedText(`${PROMPT}\n${PROMPT}`).track(
      new ShellMark(MarkKind.Property, "Cwd=/work", 0),
      new ShellMark(MarkKind.PromptStart, null, 0),
      new ShellMark(MarkKind.PromptEnd, null, end),
      new ShellMark(MarkKind.PromptStart, null, end),
      new ShellMark(MarkKind.PromptEnd, null, 2 * end + 1));

    assert.deepEqual([tracker.isAtPrompt, tracker.promptIdentity, tracker.promptEndOffset], [true, end, 2 * end + 1]);
  });

  it("keeps a prompt of several lines whose last line alone is drawn again, without its start mark", () => {
    const prompt: string = `[main] ~/work\n${PROMPT}`;
    const tracker: CommandTracker = new TrackedText(`${prompt}\n${PROMPT}`).track(
      new ShellMark(MarkKind.PromptStart, null, 0),
      new ShellMark(MarkKind.PromptEnd, null, prompt.length),
      new ShellMark(MarkKind.PromptEnd, null, prompt.length + 1 + PROMPT.length));

    assert.deepEqual([tracker.promptIdentity, tracker.promptEndOffset], [prompt.length, prompt.length + 1 + PROMPT.length]);
  });

  it("takes a prompt of several lines as new when a print of its first line came before its last line's drawing", () => {
    const prompt: string = `[main] ~/work\n${PROMPT}`;
    const text: string = `${prompt}\n[main] ~/work\n${PROMPT}`;
    const tracker: CommandTracker = new TrackedText(text).track(
      new ShellMark(MarkKind.PromptStart, null, 0),
      new ShellMark(MarkKind.PromptEnd, null, prompt.length),
      new ShellMark(MarkKind.PromptEnd, null, text.length));

    assert.deepEqual([tracker.promptIdentity, tracker.promptEndOffset], [text.length, text.length]);
  });

  it("takes a prompt whose last line is empty as new when a line end alone came before its drawing", () => {
    const prompt: string = "[main] ~/work\n";
    const text: string = `${prompt}\n`;
    const tracker: CommandTracker = new TrackedText(text).track(
      new ShellMark(MarkKind.PromptStart, null, 0),
      new ShellMark(MarkKind.PromptEnd, null, prompt.length),
      new ShellMark(MarkKind.PromptEnd, null, text.length));

    assert.deepEqual([tracker.promptIdentity, tracker.promptEndOffset], [text.length, text.length]);
  });

  it("takes every end of a prompt whose start never came as a new prompt", () => {
    const text: string = `${PROMPT}\n`;
    const tracker: CommandTracker = new TrackedText(text)
      .track(new ShellMark(MarkKind.PromptEnd, null, PROMPT.length), new ShellMark(MarkKind.PromptEnd, null, text.length));

    assert.deepEqual([tracker.promptIdentity, tracker.promptEndOffset], [text.length, text.length]);
  });

  it("keeps the prompt through several drawings", () => {
    const end: number = PROMPT.length;
    const marks: ShellMark[] = [new ShellMark(MarkKind.PromptStart, null, 0), new ShellMark(MarkKind.PromptEnd, null, end)];
    for (let drawing: number = 1; drawing <= 3; drawing++)
      marks.push(new ShellMark(MarkKind.PromptStart, null, drawing * (end + 1) - 1), new ShellMark(MarkKind.PromptEnd, null, (drawing + 1) * (end + 1) - 1));

    assert.equal(new TrackedText(PROMPT + `\n${PROMPT}`.repeat(3)).track(...marks).promptIdentity, end);
  });

  for (const row of [
    new NewPromptCase("another prompt's text", `${PROMPT}\n# `, []),
    new NewPromptCase("a folder report between, even of the same folder", `${PROMPT}\n${PROMPT}`, [new ShellMark(MarkKind.Property, "Cwd=/work", PROMPT.length)]),
    new NewPromptCase("a command's end between", `${PROMPT}\n${PROMPT}`, [new ShellMark(MarkKind.CommandEnd, "0", PROMPT.length)]),
    new NewPromptCase("a command's start between", `${PROMPT}\n${PROMPT}`, [new ShellMark(MarkKind.OutputStart, null, PROMPT.length)]),
    new NewPromptCase("other output between", `${PROMPT}done\n${PROMPT}`, []),
    new NewPromptCase("only line ends between", `${PROMPT}\n\n${PROMPT}`, []),
    new NewPromptCase("only spaces between", `${PROMPT}\t \u3000\n${PROMPT}`, []),
    new NewPromptCase("a second prompt start between", `${PROMPT}\n${PROMPT}`, [new ShellMark(MarkKind.PromptStart, null, PROMPT.length)])
  ])
    it(`takes a prompt end after ${row.description} as a new prompt`, () => {
      const end: number = row.text.length;
      const tracker: CommandTracker = new TrackedText(row.text).track(
        new ShellMark(MarkKind.Property, "Cwd=/work", 0),
        new ShellMark(MarkKind.PromptStart, null, 0),
        new ShellMark(MarkKind.PromptEnd, null, PROMPT.length),
        ...row.between,
        new ShellMark(MarkKind.PromptStart, null, row.text.lastIndexOf("\n")),
        new ShellMark(MarkKind.PromptEnd, null, end));

      assert.deepEqual([tracker.isAtPrompt, tracker.promptIdentity, tracker.promptEndOffset], [true, end, end]);
    });
});
