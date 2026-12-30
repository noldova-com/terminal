/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { HeldReason } from "../../src/enums/held-reason.ts";
import { InputState } from "../../src/enums/input-state.ts";
import type { EnteredInput } from "../../src/models/entered-input.ts";
import { TypedLineWatch } from "../../src/services/typed-line-watch.ts";

/** Long enough that only an answer that shows it can end the wait. */
const LONG: number = 60_000;
const SHORT: number = 20;
const NOTHING: EnteredInput = { line: null, held: null };
const heldFor = (held: HeldReason): EnteredInput => ({ line: null, held });
const UNSEEN: EnteredInput = heldFor(HeldReason.Unseen);
const KEY: EnteredInput = heldFor(HeldReason.Key);
const SECRET: EnteredInput = heldFor(HeldReason.Secret);
const BEGUN: EnteredInput = heldFor(HeldReason.Begun);
const entered = (text: string): EnteredInput => ({ line: { text, end: "\r", receivers: 1 }, held: null });

/** A terminal and the lines on its screen, the last one up to the cursor. */
class Screen {
  public readonly watch: TypedLineWatch;
  public lines: readonly string[] | null;
  public asksForSecret: boolean = false;
  public receivers: number = 1;
  public readStateAsync: () => Promise<InputState> = () => Promise.resolve(InputState.Open);

  public constructor(line: string | null = "$ ", milliseconds: number = LONG) {
    this.lines = Object.isNull(line) ? null : [line];
    this.watch = new TypedLineWatch(t => Promise.resolve(this.lines?.slice(-t) ?? null), milliseconds);
  }

  public askAsync(data: string): Promise<EnteredInput> {
    return this.watch.typeAsync(data, this.receivers, this.asksForSecret, () => this.readStateAsync());
  }

  /** Types each key, and draws what the program makes of all that was typed before the next one. */
  public async typeAsync(keys: string, draw: (typed: string) => string = t => `$ ${t}`): Promise<readonly EnteredInput[]> {
    const answers: EnteredInput[] = [];
    let typed: string = String.empty;
    for (const key of keys) {
      const answer: Promise<EnteredInput> = this.askAsync(key);
      typed = key === "\u007f" ? typed.slice(0, -1) : typed + key;
      answers.push(await answer);
      this.show(draw(typed));
    }
    return answers;
  }

  public show(...lines: readonly string[]): void {
    this.lines = lines;
    this.watch.receive();
  }
}

describe("TypedLineWatch", () => {
  it("gives a line out whole at its Enter, once it was seen as it was typed, with one character taken back", async () => {
    const screen: Screen = new Screen();

    const before: readonly EnteredInput[] = await screen.typeAsync("lsx\u007f");

    assert.deepEqual(before, [NOTHING, NOTHING, NOTHING, NOTHING]);
    assert.deepEqual(await screen.askAsync("\r"), entered("ls"));
    assert.equal(screen.watch.isBegun, false);
  });

  it("waits at Enter until the line is drawn", async () => {
    const screen: Screen = new Screen();
    await screen.askAsync("ls");

    const answer: Promise<EnteredInput> = screen.askAsync("\r");
    const isWaiting: boolean = screen.watch.isWaiting;
    screen.show("$ l");
    screen.show("$ ls");

    assert.deepEqual([isWaiting, await answer, screen.watch.isWaiting], [true, entered("ls"), false]);
  });

  it.each<readonly [name: string, draw: (typed: string) => string]>([
    ["nothing", () => "Say it> "],
    ["stars", t => `Say it> ${"*".repeat(t.length)}`],
    ["the line anew with other signs", t => `> ${"#".repeat(t.length)} hidden`],
    ["another start of the line", t => `other> ${t}`],
    ["a part of it", t => `Say it> ${t.slice(1)}`],
    ["more after it", t => `Say it> ${t}!`]
  ])("keeps a line back when the program draws %s", async (_name, draw) => {
    const screen: Screen = new Screen("Say it> ", SHORT);
    await screen.typeAsync("word", draw);

    assert.deepEqual(await screen.askAsync("\r"), UNSEEN);
  });

  it("takes no line that stood there before its first key for one that was typed", async () => {
    const screen: Screen = new Screen("$ word", SHORT);
    await screen.typeAsync("word", () => "$ word");

    assert.deepEqual(await screen.askAsync("\r"), UNSEEN);
  });

  it.each(["***", "x", "XXXX", "#"])("keeps back a line of one sign that programs draw as a cover: %s", async text => {
    const screen: Screen = new Screen("$ ", SHORT);
    await screen.typeAsync(text);

    assert.deepEqual(await screen.askAsync("\r"), UNSEEN);
  });

  it.each(["\t", "\u001b[A", "\u0015", "\u0004", "\u001b", "\n", "a\rb"])("keeps the whole line back after a key or a text that makes something else of it: %j", async key => {
    const screen: Screen = new Screen("$ ", SHORT);
    await screen.typeAsync("ls");

    const answers: readonly EnteredInput[] = [await screen.askAsync(key), await screen.askAsync("a"), await screen.askAsync("\u007f"), await screen.askAsync("\r")];
    screen.show("$ ");
    await screen.typeAsync("pwd");

    assert.deepEqual([answers, await screen.askAsync("\r")], [Array.from({ length: 4 }, () => key === "\t" ? heldFor(HeldReason.Tab) : KEY), entered("pwd")]);
  });

  it("keeps a line back for good once any look at the terminal told of hidden input, or no look could be had", async () => {
    for (const [look, reason] of [[() => Promise.resolve(InputState.Hidden), HeldReason.Secret], [() => Promise.resolve(InputState.SigningIn), HeldReason.SigningIn],
      [() => Promise.resolve(InputState.Unknown), HeldReason.Unknown], [() => Promise.reject(new Error("The system didn't answer.")), HeldReason.Unknown]] as const) {
      const screen: Screen = new Screen("$ ", SHORT);
      screen.readStateAsync = look;
      await screen.typeAsync("a");
      screen.readStateAsync = () => Promise.resolve(InputState.Open);
      screen.show("$ a");
      await screen.typeAsync("bc", t => `$ a${t}`);

      assert.deepEqual(await screen.askAsync("\r"), heldFor(reason));
    }
  });

  it("keeps a line back when its look has no answer in time, though it was seen", async () => {
    const screen: Screen = new Screen("$ ", SHORT);
    screen.readStateAsync = () => new Promise<InputState>(() => undefined);
    await screen.typeAsync("ls");

    assert.deepEqual(await screen.askAsync("\r"), heldFor(HeldReason.Unknown));
  });

  it("keeps a line back when the last line asks for a secret at any of its keys, its Enter too", async () => {
    const first: Screen = new Screen("Password: ", SHORT);
    first.asksForSecret = true;
    await first.typeAsync("a", t => `Password: ${t}`);
    first.asksForSecret = false;
    const last: Screen = new Screen("$ ", SHORT);
    await last.typeAsync("ls");
    last.asksForSecret = true;

    assert.deepEqual([await first.askAsync("\r"), await last.askAsync("\r")], [SECRET, SECRET]);
  });

  it("names the receivers a line began with, whatever the keys after its first one name, and Ctrl+C too", async () => {
    const screen: Screen = new Screen();
    await screen.typeAsync("ls");
    screen.receivers = 2;
    const enter: EnteredInput = await screen.askAsync("\r");
    screen.show("$ ");
    await screen.typeAsync("a");
    screen.receivers = 3;
    await screen.askAsync("\u001b[200~b\u001b[201~");
    screen.show("$ ab");
    const pasted: EnteredInput = await screen.askAsync("\r");
    screen.show("$ ");
    await screen.typeAsync("a");
    screen.receivers = 4;
    const interrupt: EnteredInput = await screen.askAsync("\u0003");

    assert.deepEqual([enter, pasted, interrupt].map(t => t.line), [{ text: "ls", end: "\r", receivers: 1 }, { text: "ab", end: "\r", receivers: 2 },
      { text: String.empty, end: "\u0003", receivers: 3 }]);
  });

  it("keeps a line back when something else was typed there before it, on it or while its Enter waits", async () => {
    const before: Screen = new Screen("$ ", SHORT);
    before.watch.follow("a");
    const middle: Screen = new Screen("$ ", SHORT);
    await middle.typeAsync("ls");
    middle.watch.follow("a");
    const after: Screen = new Screen("$ ");
    await after.askAsync("ls");
    const waiting: Promise<EnteredInput> = after.askAsync("\r");
    after.watch.follow("a");
    after.show("$ ls");

    assert.deepEqual([await before.askAsync("b"), await before.askAsync("\r"), await middle.askAsync("\r"), await waiting], [BEGUN, BEGUN, BEGUN, UNSEEN]);
  });

  it("keeps a line back that is entered with the input it came in", async () => {
    const screen: Screen = new Screen("$ ", SHORT);

    assert.deepEqual([await screen.askAsync("ls\r"), screen.watch.isBegun], [KEY, false]);
  });

  it("keeps back what is typed into a full-screen program", async () => {
    const screen: Screen = new Screen(null, SHORT);
    await screen.askAsync("ls");

    assert.deepEqual(await screen.askAsync("\r"), UNSEEN);
  });

  it("gives a paste of several lines out when the program takes it as text and shows each of its lines", async () => {
    const screen: Screen = new Screen();
    await screen.askAsync("\u001b[200~one\rtwo\u001b[201~");
    const answer: Promise<EnteredInput> = screen.askAsync("\r");
    screen.watch.leaveLine();
    screen.show("$ one", "two");
    const hidden: Screen = new Screen("$ ", SHORT);
    await hidden.askAsync("\u001b[200~one\rtwo\u001b[201~");
    hidden.show("$ one", "***");

    assert.deepEqual([await answer, await hidden.askAsync("\r")], [entered("one\rtwo"), UNSEEN]);
  });

  it("takes nothing for the line that a program prints below it after Enter", async () => {
    const screen: Screen = new Screen("> ");
    await screen.askAsync("word");

    const answer: Promise<EnteredInput> = screen.askAsync("\r");
    screen.watch.leaveLine();

    assert.deepEqual(await answer, UNSEEN);
  });

  it("gives Ctrl+C out where no hidden input is asked for, and starts a new line at it", async () => {
    const open: Screen = new Screen();
    await open.typeAsync("ls\t");
    const shared: EnteredInput = await open.askAsync("\u0003");
    open.show("$ ");
    await open.typeAsync("pwd");
    const hidden: Screen = new Screen();
    hidden.readStateAsync = () => Promise.resolve(InputState.Hidden);
    const asking: Screen = new Screen("Password: ");
    asking.asksForSecret = true;

    assert.deepEqual([shared, await open.askAsync("\r"), await hidden.askAsync("\u0003"), await asking.askAsync("\u0003")],
      [{ line: { text: String.empty, end: "\u0003", receivers: 1 }, held: null }, entered("pwd"), SECRET, SECRET]);
  });

  it("gives nothing out for an Enter on an empty line", async () => {
    const screen: Screen = new Screen();
    const first: EnteredInput = await screen.askAsync("\r");
    await screen.typeAsync("a\u007f");

    assert.deepEqual([first, await screen.askAsync("\r")], [NOTHING, NOTHING]);
  });

  it("tells whether something typed stands there, until an Enter, Ctrl+C or the shell's end", async () => {
    const { watch }: Screen = new Screen();
    const told: boolean[] = [watch.isBegun];
    for (const act of [() => watch.follow("a"), () => watch.follow("\u0004"), () => watch.follow("\r"), () => watch.follow("ls\r"), () => watch.follow("\u001b\r"),
      () => watch.follow("\u0003"), () => watch.doubt(), () => watch.end()]) {
      act();
      told.push(watch.isBegun);
    }

    assert.deepEqual(told, [false, true, true, false, false, true, false, true, false]);
  });
});
