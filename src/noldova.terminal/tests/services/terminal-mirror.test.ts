/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Resources as ProtocolResources, TerminalInputStart, TerminalSize, type TerminalLine, type TerminalRunOutput } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it } from "vitest";

import type { CursorLine } from "../../src/models/cursor-line.ts";
import { MirrorLine } from "../../src/models/mirror-line.ts";
import type { MirrorSnapshot } from "../../src/models/mirror-snapshot.ts";
import { TerminalHistoryPaths } from "../../src/models/terminal-history-paths.ts";
import { Resources } from "../../src/resources.ts";
import { TerminalHistory } from "../../src/services/terminal-history.ts";
import { TerminalMirror } from "../../src/services/terminal-mirror.ts";

let folder: string = String.empty;
let histories: number = 0;

class MirrorRecorder {
  public readonly replies: string[] = [];
  public readonly parsed: number[] = [];
  public readonly titles: string[] = [];
  public readonly screens: boolean[] = [];
  public readonly history: TerminalHistory = MirrorRecorder.createHistory();
  private readonly waiters: (() => void)[] = [];

  public create(columns: number = 80, rows: number = 24): TerminalMirror {
    return new TerminalMirror(new TerminalSize(columns, rows), this.history, {
      onReply: t => this.replies.push(t),
      onParsed: t => {
        this.parsed.push(t);
        for (const waiter of this.waiters.splice(0))
          waiter();
      },
      onTitleChanged: t => this.titles.push(t),
      onScreenChanged: t => this.screens.push(t)
    });
  }

  public nextParsedAsync(): Promise<void> {
    return new Promise<void>(resolve => this.waiters.push(resolve));
  }

  public async readAllAsync(): Promise<TerminalLine[]> {
    const lines: TerminalLine[] = [];
    for (let start: number = this.history.stored.start; start < this.history.stored.end; start += ProtocolResources.maximumPageLines)
      lines.push(...(await this.history.readAsync(start, ProtocolResources.maximumPageLines)).lines);
    return lines;
  }

  private static createHistory(): TerminalHistory {
    histories += 1;
    return new TerminalHistory(new TerminalHistoryPaths(join(folder, `${histories}-1.jsonl`), join(folder, `${histories}-2.jsonl`)), ProtocolResources.defaultStoredLimit,
      () => undefined);
  }
}

class MirrorSteps {
  public static writeAsync(mirror: TerminalMirror, data: string): Promise<MirrorSnapshot> {
    mirror.write(data);
    return mirror.snapshotAsync();
  }

  public static flushAsync(mirror: TerminalMirror): Promise<MirrorSnapshot> {
    return MirrorSteps.writeAsync(mirror, "\r\n".repeat(2 * (Resources.scrollback + 24)));
  }

  public static at(number: number): MirrorLine {
    return new MirrorLine(number, undefined);
  }

  public static async cursorAsync(mirror: TerminalMirror): Promise<number> {
    return (await mirror.anchorAsync(null)).number;
  }

  public static async textsAsync(mirror: TerminalMirror, start: MirrorLine, end: MirrorLine | null): Promise<readonly string[]> {
    return (await mirror.readLinesAsync(start, end, 100)).lines.map(t => t.text);
  }

  public static joined(lines: readonly TerminalLine[]): string {
    return lines.map(t => (t.isWrapped ? String.empty : "\n") + t.text).join(String.empty).replace(/\n+$/u, "\n");
  }
}

describe("TerminalMirror", () => {
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "terminal-mirror-"));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it("reports each write as parsed, at the offset after it", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create();

    mirror.write("ab");
    mirror.write("cde");
    await mirror.snapshotAsync();

    assert.deepEqual(recorder.parsed, [2, 5]);
    mirror.dispose();
  });

  it("tells its listener each switch to the alternate screen and back, whichever mode a program uses, and nothing for a write that stays", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create();

    await MirrorSteps.writeAsync(mirror, "\u001b[?1049hvim\u001b[?1049l\u001b[?47hless\u001b[?47l\u001b[?1047h\u001b[?1047l");
    await MirrorSteps.writeAsync(mirror, "\u001b[?1049lplain");

    assert.deepEqual(recorder.screens, [true, false, true, false, true, false]);
    mirror.dispose();
  });

  it("answers a device attributes query while no window is attached", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create();

    mirror.write("\u001b[c");
    await mirror.snapshotAsync();

    assert.equal(recorder.replies.length, 1);
    assert.match(recorder.replies[0] ?? String.empty, /^\u001b\[\?[\d;]+c$/u);
    mirror.dispose();
  });

  it("answers a cursor position query at its size after a resize", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create();

    mirror.write("x");
    mirror.resize(new TerminalSize(10, 5));
    mirror.write("\u001b[3;99H\u001b[6n");
    await mirror.snapshotAsync();

    assert.deepEqual(recorder.replies, ["\u001b[3;10R"]);
    mirror.dispose();
  });

  it("keeps the title, cut to 4096 characters", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create();

    const titles: string[] = [mirror.title];
    mirror.write("\u001b]0;build\u0007");
    await mirror.snapshotAsync();
    titles.push(mirror.title);
    mirror.write(`\u001b]2;${"t".repeat(5_000)}\u0007`);
    await mirror.snapshotAsync();
    titles.push(mirror.title);

    assert.deepEqual(titles.slice(0, 2), [String.empty, "build"]);
    assert.equal(titles[2]?.length, 4_096);
    assert.deepEqual(recorder.titles.map(t => t.length), [5, 4_096]);
    mirror.dispose();
  });

  it("snapshots the screen with the offset it covers and the unfinished sequence after it", async () => {
    const mirror: TerminalMirror = new MirrorRecorder().create();

    mirror.write("hello\r\nworld\u001b]0;ti");
    const snapshot: MirrorSnapshot = await mirror.snapshotAsync();

    assert.match(snapshot.snapshot, /hello\r\nworld/u);
    assert.equal(snapshot.pending, "\u001b]0;ti");
    assert.equal(snapshot.offset, 18);
    mirror.dispose();
  });

  it("stores the lines that leave the scrollback in order, and keeps the latest rows for a snapshot", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 5);
    let text: string = String.empty;
    for (let index: number = 1; index <= 2600; index++)
      text += `line ${index}\r\n`;

    const snapshot: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, text);
    const first: readonly TerminalLine[] = (await recorder.history.readAsync(0, 500)).lines;
    const second: readonly TerminalLine[] = (await recorder.history.readAsync(1500, 500)).lines;

    assert.equal(recorder.history.stored.end, 1596);
    assert.deepEqual([first[0]?.text, first[499]?.text], ["line 1", "line 500"]);
    assert.deepEqual([second[0]?.text, second[95]?.text], ["line 1501", "line 1596"]);
    assert.ok(snapshot.snapshot.includes("line 1597") && snapshot.snapshot.includes("line 2600"));
    assert.equal(snapshot.snapshot.includes("line 1596"), false);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("clears the stored lines when the saved lines are erased or the terminal resets", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 3);

    for (const clearing of ["\u001b[3J", "\u001b[?3J", "\u001bc"]) {
      await MirrorSteps.writeAsync(mirror, "old-row\r\n".repeat(1200) + "clear-a\r\nclear-b\r\nclear-c\r\nclear-d\r\n");
      assert.ok(recorder.history.stored.end > recorder.history.stored.start);
      const snapshot: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, `${clearing}clear-e\r\nclear-f\r\nclear-g\r\nclear-h\r\n`);

      assert.equal((await recorder.history.readAsync(0, 10)).lines.length, 0);
      assert.equal(snapshot.snapshot.includes("old-row"), false);
      assert.equal(snapshot.snapshot.includes("clear-c"), clearing !== "\u001bc");
      assert.ok(snapshot.snapshot.includes("clear-e"));
    }
    await MirrorSteps.writeAsync(mirror, "\u001b[2J\u001b[1J\u001b[4J");
    assert.equal((await recorder.history.readAsync(0, 10)).lines.length, 0);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("stores nothing of the alternate screen", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 3);
    await MirrorSteps.writeAsync(mirror, "normal\r\n".repeat(1100));
    const stored: number = recorder.history.stored.end;

    const snapshot: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "\u001b[?1049h" + "alternate\r\n".repeat(20) + "\u001b[3J");
    await MirrorSteps.writeAsync(mirror, "\u001b[?1049l");

    assert.equal(recorder.history.stored.end, stored);
    assert.equal(recorder.history.stored.start, 0);
    assert.ok(snapshot.snapshot.includes("\u001b[?1049h"));
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("starts no line on the alternate screen, so it reads and places none there, and reads one at the normal screen's prompt", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 3);

    await MirrorSteps.writeAsync(mirror, "\u001b[?1049h> ");
    mirror.startInput();
    const alternate: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "dd");
    const alternateLine: string | null = await mirror.endInput();
    await MirrorSteps.writeAsync(mirror, "\u001b[?1049l$ ");
    mirror.startInput();
    const normal: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "ls");

    assert.deepEqual([alternate.input, alternateLine, normal.input?.column, await mirror.endInput()], [null, null, 2, "ls"]);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("gives each marked command's first row, counted above the cursor, the line it wrapped from included", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 10);

    mirror.write("$ ls\r\n");
    mirror.markCommand(6);
    mirror.write(`out\r\n$ ${"x".repeat(25)}`);
    mirror.markCommand(40);
    const snapshot: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "\r\nend\r\n$ ");

    assert.deepEqual(snapshot.commandRows.map(t => [t.offset, t.rowsAbove]), [[6, 5], [40, 3]]);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("marks no command on the alternate screen or below the cursor, and forgets marks on a reset or once their rows scroll out", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 5);

    mirror.write("a\r\nb\r\n$ ls\r\n");
    mirror.markCommand(10);
    const alternate: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "\u001b[?1049h");
    mirror.markCommand(20);
    await MirrorSteps.writeAsync(mirror, "\u001b[?1049l");
    const above: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "\u001b[H");
    const below: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "\u001b[5H");
    const flushed: MirrorSnapshot = await MirrorSteps.flushAsync(mirror);
    mirror.write("$ ls\r\n");
    mirror.markCommand(30);
    const reset: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "\u001bc");

    assert.deepEqual([alternate.commandRows, above.commandRows, below.commandRows.map(t => [t.offset, t.rowsAbove]), flushed.commandRows, reset.commandRows],
      [[], [], [[10, 2]], [], []]);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("keeps the latest marked commands, up to the protocol's limit", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 5);

    for (let offset: number = 0; offset < ProtocolResources.maximumCommandRows + 2; offset++) {
      mirror.write("$ ls\r\n");
      mirror.markCommand(offset);
    }
    const snapshot: MirrorSnapshot = await mirror.snapshotAsync();

    assert.deepEqual(snapshot.commandRows.map(t => t.offset), Array.from({ length: ProtocolResources.maximumCommandRows }, (_, index) => index + 2));
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("keeps the latest rows when the screen shrinks and grows", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 5);
    await MirrorSteps.writeAsync(mirror, "a1\r\na2\r\na3\r\na4\r\na5");

    mirror.resize(new TerminalSize(20, 3));
    await mirror.snapshotAsync();
    const shrunk: number = (await recorder.history.readAsync(0, 10)).lines.length;
    mirror.resize(new TerminalSize(8, 6));
    await MirrorSteps.writeAsync(mirror, "\r\nlonger line\r\n");
    mirror.resize(new TerminalSize(20, 6));
    const snapshot: MirrorSnapshot = await mirror.snapshotAsync();

    assert.deepEqual([shrunk, (await recorder.history.readAsync(0, 10)).lines.length], [0, 0]);
    assert.ok(snapshot.snapshot.includes("a1") && snapshot.snapshot.includes("a5"));
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("gives the same snapshot after narrowing and widening, and stores nothing", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const restoredRecorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(80, 5);
    const restored: TerminalMirror = restoredRecorder.create(80, 5);
    const before: MirrorSnapshot = await MirrorSteps.writeAsync(mirror, "\u001b[31mred-output-with-a-long-line\u001b[0m\r\nwide-界-🙂-output\r\n");

    mirror.resize(new TerminalSize(2, 5));
    mirror.resize(new TerminalSize(80, 5));
    const after: MirrorSnapshot = await MirrorSteps.writeAsync(restored, (await mirror.snapshotAsync()).snapshot);

    assert.equal(after.snapshot, before.snapshot);
    assert.deepEqual([recorder.history.stored.end, restoredRecorder.history.stored.end], [0, 0]);
    mirror.dispose();
    restored.dispose();
    await recorder.history.closeAsync();
    await restoredRecorder.history.closeAsync();
  });

  it("stores the rows a resize pushes beyond the scrollback without losing or repeating one", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 5);
    const lines: string[] = Array.from({ length: 500 }, (_t, index) => `line-${String(index).padStart(3, "0")}`);
    await MirrorSteps.writeAsync(mirror, lines.join("\r\n") + "\r\n");

    mirror.resize(new TerminalSize(2, 5));
    await mirror.snapshotAsync();
    const stored: number = recorder.history.stored.end;
    mirror.resize(new TerminalSize(20, 5));
    await MirrorSteps.flushAsync(mirror);

    assert.ok(stored > 0);
    assert.equal(MirrorSteps.joined(await recorder.readAllAsync()), "\n" + lines.join("\n") + "\n");
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("stores nothing from a resize xterm runs after the mirror is disposed", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 5);
    await MirrorSteps.writeAsync(mirror, Array.from({ length: 500 }, (_t, index) => `line-${String(index).padStart(3, "0")}`).join("\r\n") + "\r\n");

    mirror.resize(new TerminalSize(2, 5));
    const parsed: Promise<void> = recorder.nextParsedAsync();
    mirror.write(String.empty);
    mirror.dispose();
    await parsed;

    assert.equal(recorder.history.stored.end, 0);
    await recorder.history.closeAsync();
  });

  it("goes on storing after an alternate screen while its scrollback is full", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 3);
    const expected: string[] = Array.from({ length: 1100 }, (_t, index) => `normal-${index}`);
    await MirrorSteps.writeAsync(mirror, expected.join("\r\n") + "\r\n");
    const stored: number = recorder.history.stored.end;

    await MirrorSteps.writeAsync(mirror, "\u001b[?1049h" + "alternate\r\n".repeat(20) + "\u001b[3J");
    const during: number = recorder.history.stored.end;
    await MirrorSteps.writeAsync(mirror, "\u001b[?1049lafter-alternate\r\n");
    await MirrorSteps.flushAsync(mirror);

    assert.equal(during, stored);
    assert.equal(MirrorSteps.joined(await recorder.readAllAsync()), "\n" + [...expected, "after-alternate"].join("\n") + "\n");
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("keeps each line's number while lines leave for the stored history, and gives a range's lines it still holds, counting the rest as cut", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 5);
    await MirrorSteps.writeAsync(mirror, "first\r\n");
    const firstCursor: number = await MirrorSteps.cursorAsync(mirror);
    await MirrorSteps.writeAsync(mirror, Array.from({ length: 2000 }, (_t, index) => `line ${index + 1}\r\n`).join(String.empty));

    const cursor: number = await MirrorSteps.cursorAsync(mirror);
    const tail: TerminalRunOutput = await mirror.readLinesAsync(MirrorSteps.at(1999), null, 10);
    const middle: TerminalRunOutput = await mirror.readLinesAsync(MirrorSteps.at(1500), MirrorSteps.at(1502), 10);
    const latest: TerminalRunOutput = await mirror.readLinesAsync(MirrorSteps.at(0), null, 5);
    const gone: TerminalRunOutput = await mirror.readLinesAsync(MirrorSteps.at(0), MirrorSteps.at(3), 10);
    const all: TerminalRunOutput = await mirror.readLinesAsync(MirrorSteps.at(1), MirrorSteps.at(2001), 5_000);

    assert.deepEqual([firstCursor, cursor], [1, 2001]);
    assert.deepEqual([tail.lines.map(t => t.text), tail.cutLines], [["line 1999", "line 2000", String.empty], 0]);
    assert.deepEqual([middle.lines.map(t => t.text), middle.cutLines], [["line 1500", "line 1501"], 0]);
    assert.deepEqual([latest.lines.map(t => t.text), latest.cutLines], [["line 1997", "line 1998", "line 1999", "line 2000", String.empty], 1997]);
    assert.deepEqual([gone.lines, gone.cutLines], [[], 3]);
    assert.ok(recorder.history.stored.end > 0 && all.cutLines > 0);
    assert.deepEqual([all.cutLines + all.lines.length, all.lines[0]?.text, all.lines.at(-1)?.text], [2000, `line ${all.cutLines + 1}`, "line 2000"]);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("starts a range's lines at a line's start, cutting the continued rows of a longer line its first rows fall in", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(10, 5);
    await MirrorSteps.writeAsync(mirror, `x\r\n${"a".repeat(25)}\r\n`);

    const whole: TerminalRunOutput = await mirror.readLinesAsync(MirrorSteps.at(1), MirrorSteps.at(4), 10);
    const continued: TerminalRunOutput = await mirror.readLinesAsync(MirrorSteps.at(2), null, 10);
    const limited: TerminalRunOutput = await mirror.readLinesAsync(MirrorSteps.at(1), null, 3);

    assert.deepEqual(whole.lines.map(t => [t.text, t.isWrapped]), [["a".repeat(10), false], ["a".repeat(10), true], ["a".repeat(5), true]]);
    assert.deepEqual([continued.lines.map(t => t.text), continued.cutLines], [[String.empty], 2]);
    assert.deepEqual([limited.lines.map(t => t.text), limited.cutLines], [[String.empty], 3]);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("reads the cursor's line over the rows it wraps to, what stands before the cursor, and the title, and no line of the alternate screen or once disposed", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(10, 5);
    mirror.write(`above\r\n\u001b]0;Command Prompt\u0007${"a".repeat(25)}\u001b[1A`);
    const wrapped: CursorLine | null = await mirror.readCursorLineAsync();
    mirror.write("\r\n\n\n\nlast>");
    const last: CursorLine | null = await mirror.readCursorLineAsync();
    mirror.write("\u001b[?1049h>");
    const alternate: CursorLine | null = await mirror.readCursorLineAsync();
    const late: Promise<CursorLine | null> = mirror.readCursorLineAsync();
    mirror.dispose();

    assert.deepEqual([wrapped?.text.trimEnd(), wrapped?.beforeCursor, wrapped?.title], ["a".repeat(25), "a".repeat(15), "Command Prompt"]);
    assert.equal(last?.isExactly("last>"), true);
    assert.deepEqual([alternate?.text, alternate?.beforeCursor, alternate?.title, await late], [String.empty, String.empty, "Command Prompt", null]);
    await recorder.history.closeAsync();
  });

  it("gives the last lines up to the cursor, each over all its rows, and none of a full-screen program or once disposed", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(10, 5);
    mirror.write(`above\r\n${"a".repeat(25)}\r\n> bcd\u001b[1D`);
    const last: readonly string[] | null = await mirror.readLinesToCursorAsync(1);
    const all: readonly string[] | null = await mirror.readLinesToCursorAsync(9);
    mirror.write("\u001b[?1049h>");
    const alternate: readonly string[] | null = await mirror.readLinesToCursorAsync(1);
    const late: Promise<readonly string[] | null> = mirror.readLinesToCursorAsync(1);
    mirror.dispose();

    assert.deepEqual([last, all, alternate, await late], [["> bc"], ["above", "a".repeat(25), "> bc"], null, null]);
    await recorder.history.closeAsync();
  });

  it("gives a line whole though the shell clears each row it goes on to, as zsh does, and ends it at a row that isn't full", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(10, 8);
    mirror.write("short\r\n% abcdefgh \r\u001b[Kijklmnopqr \r\u001b[Kst");
    const narrow: readonly string[] | null = await mirror.readLinesToCursorAsync(2);
    mirror.write("\r\n% abcdef\u6f22 \r\u001b[Kgh");
    const wide: readonly string[] | null = await mirror.readLinesToCursorAsync(1);
    mirror.dispose();

    assert.deepEqual([narrow, wide], [["short", "% abcdefghijklmnopqrst"], ["% abcdef\u6f22gh"]]);
    await recorder.history.closeAsync();
  });

  it("ends a line at a line break also when its row is full", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(10, 8);
    mirror.write("% abcdefgh\r\n\u001b[Kijkl");
    const lines: readonly string[] | null = await mirror.readLinesToCursorAsync(2);
    mirror.dispose();

    assert.deepEqual(lines, ["% abcdefgh", "ijkl"]);
    await recorder.history.closeAsync();
  });

  it.each([
    ["the row above is erased and drawn again", "\u001b[1;1H\u001b[K% abcdefgh\r\n\u001b[Kij"],
    ["a line break leads into it after the row above was drawn over", "\u001b[1;1H% abcdefgh\r\n\u001b[Kij"],
    ["everything below the first row is erased", "\u001b[1;1H\u001b[J% abcdefgh\u001b[2;1Hij"],
    ["the row above is drawn over and the next one is reached by Next Line", "\u001b[1;1H% abcdefgh\u001bE\u001b[Kij"],
    ["the row above is drawn over and the cursor is set to the next one", "\u001b[1;1H% abcdefgh\u001b[2;1H\u001b[Kij"]
  ])("forgets that a line went on to a row once %s", async (_, drawn) => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(10, 8);
    mirror.write("0123456789 \r\u001b[Kold");
    const before: readonly string[] | null = await mirror.readLinesToCursorAsync(2);
    mirror.write(drawn);
    const after: readonly string[] | null = await mirror.readLinesToCursorAsync(2);
    mirror.dispose();

    assert.deepEqual([before, after], [["0123456789old"], ["% abcdefgh", "ij"]]);
    await recorder.history.closeAsync();
  });

  it("remembers no row that a line went on to, nor the text above it, once the saved lines are erased", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(10, 8);
    mirror.write("0123456789 \r\u001b[Kold\u001b[3J");
    const lines: readonly string[] | null = await mirror.readLinesToCursorAsync(2);
    mirror.dispose();

    assert.deepEqual(lines, ["0123456789", "old"]);
    await recorder.history.closeAsync();
  });

  it("gives another sign for each that is drawn so that nobody sees it, and leaves blanks", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(40, 8);
    mirror.write("> a\u001b[8mb c\u001b[0md\u001b[44;34me\u001b[0m\u001b[41;38;5;1mg\u001b[0m\u001b[7mf\u001b[0m");
    const lines: readonly string[] | null = await mirror.readLinesToCursorAsync(1);
    mirror.dispose();

    assert.deepEqual(lines, ["> a\u0000 \u0000d\u0000\u0000f"]);
    await recorder.history.closeAsync();
  });

  it("keeps an anchored line on its own line while a resize reflows the lines above it narrower and wider, and a line anchored at another", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 10);
    await MirrorSteps.writeAsync(mirror, `${"a".repeat(30)}\r\n`);
    const first: MirrorLine = await mirror.anchorAsync(null);
    await MirrorSteps.writeAsync(mirror, "run a\r\n");
    const second: MirrorLine = await mirror.anchorAsync(null);
    const copy: MirrorLine = await mirror.anchorAsync(first);
    await MirrorSteps.writeAsync(mirror, "run b\r\n");
    const numbers: number[][] = [[first.number, second.number]];

    mirror.resize(new TerminalSize(10, 10));
    const narrower: readonly (readonly string[])[] = [
      await MirrorSteps.textsAsync(mirror, first, second), await MirrorSteps.textsAsync(mirror, second, null), await MirrorSteps.textsAsync(mirror, copy, second)
    ];
    numbers.push([first.number, second.number]);
    mirror.resize(new TerminalSize(40, 10));
    const wider: readonly (readonly string[])[] = [
      await MirrorSteps.textsAsync(mirror, first, second), await MirrorSteps.textsAsync(mirror, second, null), await MirrorSteps.textsAsync(mirror, copy, second)
    ];
    numbers.push([first.number, second.number]);
    first.dispose();
    mirror.resize(new TerminalSize(10, 10));
    const late: MirrorLine = await mirror.anchorAsync(first);

    assert.deepEqual(numbers, [[2, 3], [3, 4], [1, 2]]);
    assert.deepEqual([narrower, wider], [[["run a"], ["run b", String.empty], ["run a"]], [["run a"], ["run b", String.empty], ["run a"]]]);
    assert.deepEqual([first.number, first.index, copy.number, second.number, late.number, late.index], [1, null, 3, 4, 1, null]);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("anchors no marker on the alternate screen, keeping the normal screen's cursor line by number, across a resize", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const mirror: TerminalMirror = recorder.create(20, 10);
    await MirrorSteps.writeAsync(mirror, "a\r\nb\r\n\u001b[?1049hvim");
    const line: MirrorLine = await mirror.anchorAsync(null);
    mirror.resize(new TerminalSize(10, 10));
    await mirror.snapshotAsync();
    line.dispose();

    assert.deepEqual([line.number, line.index], [2, null]);
    mirror.dispose();
    await recorder.history.closeAsync();
  });

  it("numbers on past the lines a full reset or an erase of the saved lines removes, cutting them from a range", async () => {
    const recorder: MirrorRecorder = new MirrorRecorder();
    const reset: TerminalMirror = recorder.create(20, 5);
    await MirrorSteps.writeAsync(reset, "a\r\nb\r\nc\r\n");
    await MirrorSteps.writeAsync(reset, "\u001bcafter\r\n");
    const erasedRecorder: MirrorRecorder = new MirrorRecorder();
    const erased: TerminalMirror = erasedRecorder.create(20, 5);
    await MirrorSteps.writeAsync(erased, Array.from({ length: 10 }, (_t, index) => `l${index}`).join("\r\n"));
    const erasedCursor: number = await MirrorSteps.cursorAsync(erased);
    await MirrorSteps.writeAsync(erased, "\u001b[3J");

    const afterReset: TerminalRunOutput = await reset.readLinesAsync(MirrorSteps.at(0), null, 10);
    const afterErase: TerminalRunOutput = await erased.readLinesAsync(MirrorSteps.at(0), null, 20);

    assert.deepEqual([await MirrorSteps.cursorAsync(reset), afterReset.lines.map(t => t.text), afterReset.cutLines], [6, ["after", String.empty], 5]);
    assert.deepEqual([erasedCursor, await MirrorSteps.cursorAsync(erased)], [9, 9]);
    assert.deepEqual([afterErase.lines.map(t => t.text), afterErase.cutLines], [["l5", "l6", "l7", "l8", "l9"], 5]);
    reset.dispose();
    erased.dispose();
    await recorder.history.closeAsync();
    await erasedRecorder.history.closeAsync();
  });

  it("finds the line after a prompt on the cursor's row or the rows it wraps from, and nothing where the text differs", async () => {
    const mirror: TerminalMirror = new MirrorRecorder().create(20);

    mirror.write("C:\\work>di");
    const plain: TerminalInputStart | null = await mirror.findInputAsync("C:\\work>");
    const other: TerminalInputStart | null = await mirror.findInputAsync("C:\\Work>");
    const longer: TerminalInputStart | null = await mirror.findInputAsync("C:\\work>dir>");
    mirror.write("\r\nC:\\日本\\a long folder name>di");
    const wrapped: TerminalInputStart | null = await mirror.findInputAsync("C:\\日本\\a long folder name>");
    const kept: TerminalInputStart | null = (await mirror.snapshotAsync()).input;
    mirror.write("\u001b[?1049hC:\\work>");

    assert.deepEqual([plain, other, longer, wrapped, kept, await mirror.findInputAsync("C:\\work>")],
      [new TerminalInputStart(0, 8), null, null, new TerminalInputStart(0, 7), new TerminalInputStart(0, 7), null]);
    mirror.dispose();
  });

  it("finds the line after a prompt whose space the console skipped over", async () => {
    const mirror: TerminalMirror = new MirrorRecorder().create();
    mirror.write("C:\\my\u001b[Cwork>d");

    assert.deepEqual(await mirror.findInputAsync("C:\\my work>"), new TerminalInputStart(0, 11));
    mirror.dispose();
  });

  it("looks for a prompt's line again when output came while it looked, and finds none once it is disposed", async () => {
    const mirror: TerminalMirror = new MirrorRecorder().create();
    mirror.write("C:\\work>");

    const finding: Promise<TerminalInputStart | null> = mirror.findInputAsync("C:\\work>");
    mirror.write("d\r\n");
    const found: TerminalInputStart | null = await finding;
    const late: Promise<TerminalInputStart | null> = mirror.findInputAsync("C:\\work>");
    const entered: Promise<string | null> = mirror.enterInputAsync();
    mirror.dispose();

    assert.deepEqual([found, await late, await entered], [null, null, null]);
  });

  it("reads an entered line once the cursor leaves it, with what was still to be echoed and over the rows it wraps to", async () => {
    const mirror: TerminalMirror = new MirrorRecorder().create(20);
    mirror.write("C:\\work>echo a");
    await mirror.findInputAsync("C:\\work>");

    const entered: Promise<string | null> = mirror.enterInputAsync();
    await MirrorSteps.writeAsync(mirror, " long line of text");
    mirror.write("\r\na long line of text\r\n");

    assert.equal(await entered, "echo a long line of text");
    mirror.dispose();
  });

  it("keeps an entered line that a cleared screen took, and none that other text replaced", async () => {
    const mirror: TerminalMirror = new MirrorRecorder().create();
    const entered: (string | null)[] = [];
    for (const [typed, answer] of [["cls", "\u001b[2J\u001b[H\r\nC:\\work>"], ["dir", "\r\u001b[2KC:\\work>other\r\n"], ["", "\r\n"], ["", "ver\r\n"]] as const) {
      mirror.write(`\r\nC:\\work>${typed}`);
      await mirror.findInputAsync("C:\\work>");
      const reading: Promise<string | null> = mirror.enterInputAsync();
      mirror.write(answer);
      entered.push(await reading);
    }

    assert.deepEqual(entered, ["cls", null, null, "ver"]);
    mirror.dispose();
  });

  it("reads no entered line where none is known, or where the cursor had left it before", async () => {
    const mirror: TerminalMirror = new MirrorRecorder().create();
    mirror.write("C:\\work>dir");
    const unknown: string | null = await mirror.enterInputAsync();
    await mirror.findInputAsync("C:\\work>");
    mirror.write("\r\nmore");
    const left: string | null = await mirror.enterInputAsync();
    mirror.write("\u001b[1;1H");
    await mirror.findInputAsync("C:\\work>");

    assert.deepEqual([unknown, left], [null, null]);
    mirror.dispose();
  });
});
