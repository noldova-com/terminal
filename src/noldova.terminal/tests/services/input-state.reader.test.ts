/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";
import { describe, it } from "vitest";

import { InputState } from "../../src/enums/input-state.ts";
import { InputStateReader, type InputStateQuestion } from "../../src/services/input-state.reader.ts";

type Row = readonly [pid: number, parent: number, stat: string, tty: string, name: string];

const question = (pid: number | null, looksHidden: boolean = false): InputStateQuestion => ({ pid, looksHidden, isSsh: false });

/** A system with these processes, whose ttys are in these modes. */
function readerOf(rows: readonly Row[], modes: Readonly<Record<string, string>>, asked: string[] = [], beforeAsync: (args: readonly string[]) => Promise<unknown> = () => Promise.resolve()): InputStateReader {
  return new InputStateReader("darwin", async (file, args) => {
    asked.push(file);
    await beforeAsync(args);
    if (file !== "ps")
      return args.slice(3).map(t => `tty ${t}\nspeed 38400 baud; 24 rows; 80 columns;\nlflags: ${modes[t] ?? ""}\n`).join("");
    const which: readonly string[] = args[1]?.split(",") ?? [];
    return rows.filter(t => args[0] === "-ax" || which.includes(args[0] === "-p" ? String(t[0]) : t[3])).map(t => t.join("  ")).join("\n");
  });
}

const line: string = "icanon isig iexten echo echoe";
const hidden: string = "icanon isig iexten -echo echoe";
const editor: string = "-icanon isig iexten -echo echoe";
const raw: string = "-icanon -isig -iexten -echo -echoe";

async function statesOf(reader: InputStateReader, ...questions: readonly InputStateQuestion[]): Promise<readonly string[]> {
  return (await reader.readAsync(questions)).map(t => `${t.state}${t.isRemote ? " remote" : ""}`);
}

describe("InputStateReader", () => {
  it("tells a password prompt from a shell's line editor, a running command and a full-screen program", async () => {
    const reader: InputStateReader = readerOf([
      [10, 1, "Ss", "ttys001", "zsh"], [11, 10, "S+", "ttys001", "passwd"], [20, 1, "Ss+", "ttys002", "zsh"], [30, 1, "Ss", "ttys003", "zsh"], [31, 30, "S+", "ttys003", "cat"],
      [40, 1, "Ss", "ttys004", "zsh"], [41, 40, "S+", "ttys004", "vim"]
    ], { ttys001: hidden, ttys002: editor, ttys003: line, ttys004: raw });

    assert.deepEqual(await statesOf(reader, question(10), question(20), question(30), question(40)), [InputState.Hidden, InputState.Open, InputState.Open, InputState.Open]);
  });

  it("keeps an ssh connection apart until its session has begun, and then says it shows another computer", async () => {
    const rows: readonly Row[] = [[10, 1, "Ss", "pts/1", "bash"], [11, 10, "S+", "pts/1", "ssh"]];
    const read = (modes: string): Promise<readonly string[]> => statesOf(readerOf(rows, { "pts/1": modes }), question(10, true));

    assert.deepEqual([await read(line), await read(hidden), await read(raw)], [["SigningIn remote"], ["Hidden remote"], ["Hidden remote"]]);
    assert.deepEqual(await statesOf(readerOf(rows, { "pts/1": raw }), question(10)), ["Open remote"]);
  });

  it("knows sudo's prompt that draws stars, and looks at the tty sudo gives its command", async () => {
    const waiting: readonly Row[] = [[10, 1, "Ss", "pts/1", "bash"], [11, 10, "S+", "pts/1", "sudo"]];
    const running: readonly Row[] = [...waiting, [12, 11, "Ss+", "pts/2", "sudo"], [13, 12, "S+", "pts/2", "passwd"]];

    assert.deepEqual([
      await statesOf(readerOf(waiting, { "pts/1": editor }), question(10)),
      await statesOf(readerOf(running, { "pts/1": raw, "pts/2": hidden }), question(10)),
      await statesOf(readerOf(running, { "pts/1": raw, "pts/2": editor }), question(10)),
      await statesOf(readerOf(running, { "pts/1": raw }), question(10, true))
    ], [[InputState.Hidden], [InputState.Hidden], [InputState.Open], [InputState.Hidden]]);
  });

  it("takes a last line that asks for a password as a prompt too, when the tty doesn't tell", async () => {
    const reader: InputStateReader = readerOf([[10, 1, "Ss", "ttys001", "zsh"], [11, 10, "S+", "ttys001", "node"]], { ttys001: editor });

    assert.deepEqual(await statesOf(reader, question(10, true), question(10)), [InputState.Hidden, InputState.Open]);
  });

  it("says so when it can't read a terminal's state, and reads the system anew each time", async () => {
    const asked: string[] = [];
    const reader: InputStateReader = readerOf([[10, 1, "Ss+", "ttys001", "zsh"], [20, 1, "Ss+", "??", "zsh"]], {}, asked);
    const failing: InputStateReader = new InputStateReader("linux", () => Promise.reject(new Error("ps didn't answer.")));

    const first: readonly string[] = await statesOf(reader, question(10), question(20), question(null), question(99));
    asked.splice(0);
    await statesOf(reader, question(10));
    await statesOf(reader, question(10));

    assert.deepEqual([first, asked, await statesOf(failing, question(10)), await statesOf(reader, question(null))],
      [Array(4).fill(InputState.Unknown), ["ps", "/bin/sh", "ps", "/bin/sh"], [InputState.Unknown], [InputState.Unknown]]);
  });

  it("tells what a terminal waits for though another one is read for the first time in between", async () => {
    const between: (readonly string[])[] = [];
    const reader: InputStateReader = readerOf([[10, 1, "Ss+", "ttys001", "zsh"], [20, 1, "Ss+", "ttys002", "zsh"]], { ttys001: editor, ttys002: editor }, [], async args => {
      if (args.join(" ").startsWith("-t ttys001 ") && between.length === 0) {
        between.push([]);
        between.push(await statesOf(reader, question(20)));
      }
    });

    assert.deepEqual([await statesOf(reader, question(10)), between.at(-1)], [[InputState.Open], [InputState.Open]]);
  });

  it("reads again while no program is in front, as between a shell and its command, and says so when that stays", async () => {
    const between: readonly Row[] = [[10, 1, "Ss", "ttys001", "zsh"], [11, 10, "Z", "ttys001", "ls"]];
    const rows: Row[] = [...between];
    const asked: string[] = [];
    let reads: number = 0;
    const reader: InputStateReader = readerOf(rows, { ttys001: editor }, [], async args => {
      if (args[0] === "-c" && ++reads === 2)
        rows.splice(0, rows.length, [10, 1, "Ss+", "ttys001", "zsh"]);
    });
    const staying: InputStateReader = readerOf(between, { ttys001: editor }, asked);

    assert.deepEqual([await statesOf(reader, question(10)), reads], [[InputState.Open], 3]);
    assert.deepEqual([await statesOf(staying, question(10)), asked.filter(t => t !== "ps").length], [[InputState.Unknown], 5]);
  });

  it("never forgets hidden input for a later look: neither where nobody is in front, nor in a terminal read along with one that is looked at again", async () => {
    const modes: Record<string, string> = { ttys001: editor, ttys002: hidden, ttys003: hidden };
    const rows: Row[] = [[10, 1, "Ss", "ttys001", "zsh"], [20, 1, "Ss", "ttys002", "zsh"], [30, 1, "Ss+", "ttys003", "passwd"]];
    let reads: number = 0;
    const reader: InputStateReader = readerOf(rows, modes, [], async args => {
      if (args[0] !== "-c" || ++reads !== 2)
        return;
      rows.splice(0, rows.length, [10, 1, "Ss+", "ttys001", "zsh"], [20, 1, "Ss+", "ttys002", "zsh"], [30, 1, "Ss+", "ttys003", "zsh"]);
      modes["ttys002"] = modes["ttys003"] = editor;
    });

    assert.deepEqual([await statesOf(reader, question(10), question(20), question(30)), reads], [[InputState.Open, InputState.Hidden, InputState.Hidden], 3]);
  });

  it("doesn't take a new shell for the one that had its process id before", async () => {
    const rows: Row[] = [[10, 1, "Ss+", "ttys001", "zsh"]];
    const reader: InputStateReader = readerOf(rows, { ttys001: editor, ttys002: hidden });
    const before: readonly string[] = await statesOf(reader, question(10));
    rows.splice(0, 1, [77, 1, "Ss+", "ttys001", "zsh"], [10, 1, "Ss+", "ttys002", "passwd"]);

    assert.deepEqual([before, await statesOf(reader, question(10))], [[InputState.Open], [InputState.Hidden]]);
  });

  it("has only the prompt's words on Windows", async () => {
    const reader: InputStateReader = new InputStateReader("win32", () => Promise.reject(new Error("Nothing to ask.")));

    assert.deepEqual(await statesOf(reader, question(10, true), question(10), { pid: 10, looksHidden: false, isSsh: true }), [InputState.Hidden, InputState.Open, "Open remote"]);
  });
});
