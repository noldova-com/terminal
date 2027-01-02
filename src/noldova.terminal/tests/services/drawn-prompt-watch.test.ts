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

import { Resources } from "../../src/resources.ts";
import { Labels } from "../fixtures/labels.fixture.ts";

const SCREENS: readonly string[] = [String.empty, "\u001b[?1049h"];
const START: string = "\u001b[7;1H";
/** Behind the prompt, where its answer is typed. */
const END: string = "\u001b[7;11H";

/** What the terminal shows of each text, and whether a prompt is seen in it whole and character by character. */
async function readAsync(datas: readonly string[]): Promise<readonly (readonly [string, boolean, boolean])[]> {
  const shown: readonly string[] = await Labels.showEachAsync(datas);
  return datas.map((t, index) => [shown[index] ?? String.empty, Labels.asksAfter([t]), Labels.asksAfter([...t])]);
}

describe("DrawnPromptWatch, next to a terminal", () => {
  it.each([
    ["a step back", "Passx\bword: "], ["steps back", "Paxxxxxx\u001b[6Dssword: "], ["a column", "Passx\u001b[5Gword: "], ["the other column", "Passx\u001b[5`word: "],
    ["a place", "Passx\u001b[7;5Hword: "], ["the other place", "Passx\u001b[7;5fword: "], ["a carriage return and steps", "Passx\r\u001b[4Cword: "],
    ["a carriage return and the other steps", "Passx\r\u001b[4aword: "], ["a carriage return", "xxxxword: \rPass"], ["the row above and back", "Passx\u001b[A\u001b[B\bword: "],
    ["the row above and back otherwise", "Passx\u001b[A\u001b[e\bword: "], ["the next row and back", "xxxxword: \u001b[E\u001b[FPass"], ["another row and back", "Passx\u001b[9d\u001b[7d\bword: "],
    ["a tab", "        \rPassword\txx\u001b[2D\u001b[1Z: "], ["a tab passed over", "xxxxxxxx: \rPassword"], ["tabs by number", "xxxxxxxx\r\u001b[I: \rPassword"],
    ["the row erased behind", "Passxxxx\u001b[4D\u001b[Kword: "], ["the row erased before", "xxxxxxxx: \b\b\b\u001b[1K\rPassword"], ["the row erased", "xPassword\u001b[2K\rPassxord\b\b\b\bword: "],
    ["the screen erased behind", "Passxxxx\u001b[4D\u001b[Jword: "], ["the screen erased before", "xxxxxxxx: \b\b\b\u001b[1J\rPassword"], ["the screen erased", "xx\u001b[9;1Hx\u001b[7;1H\u001b[2JPassx\bword: "],
    ["letters taken out", "Passxxxword: \r\u001b[4C\u001b[3P"], ["letters put in", "Paord: \r\u001b[2C\u001b[3@ssw"], ["letters erased", "Passxxxx\u001b[4D\u001b[4Xword: "],
    ["a kept place", "Pass\u001b[sx\u001b[uword: "], ["a kept place, the older way", "Pass\u001b7x\u001b8word: "], ["a kept place, as a mode", "Pass\u001b[?1048hx\u001b[?1048lword: "],
    ["its end first", "\u001b[7;5Hword: \u001b[7;1HPass"], ["colors between", "Pass\u001b[31mx\u001b[0m\b\u001b[1mword\u001b[0m: "], ["cursor hidden", "\u001b[?25lPassx\bword: \u001b[?25h"]
  ])("knows a prompt drawn over with %s", async (_name, drawing) => {
    for (const [shown, whole, apart] of await readAsync(SCREENS.map(t => t + START + drawing + END)))
      assert.deepEqual([shown, whole, apart], ["Password: ", true, true]);
  });

  it("knows a prompt whatever letter was wrong first, and in whatever order its letters are drawn", async () => {
    const row: string = "Password: ";
    const datas: string[] = [];
    for (let cut: number = 0; cut < row.length - 1; cut++)
      for (const back of ["\b", "\u001b[D", `\u001b[${cut + 1}G`, `\u001b[7;${cut + 1}H`])
        datas.push(`${row.slice(0, cut)}x${back}${row.slice(cut)}`, `${row.slice(0, cut)}xyz\b\b${back}${row.slice(cut)}`);
    for (let step: number = 1; step < row.length; step++)
      if (row.length % step !== 0 || step === 1)
        datas.push([...row].map((_, index) => index * step % row.length).filter((t, index, all) => all.indexOf(t) === index)
          .concat([...row].map((_, index) => index)).map(t => `\u001b[7;${t + 1}H${row.charAt(t)}`).join(String.empty));
    datas.push([...row].map((_, index) => `\u001b[7;${row.length - index}H${row.charAt(row.length - index - 1)}`).join(String.empty));

    const read: readonly (readonly [string, boolean, boolean])[] = await readAsync(datas.flatMap(t => SCREENS.map(u => u + START + t + END)));

    assert.deepEqual(read.filter(([shown, whole, apart]) => shown !== row || !whole || !apart), []);
  });

  it.each([
    ["密碼: ", "密x\b碼: "], ["密碼: ", "密碼x\b: "], ["密碼: ", "xx碼: \r密"], ["パスワード: ", "パスxx\b\bワード: "], ["Mật khẩu: ", "Mậx\bt khẩu: "], ["Mật khẩu: ", "Mxt kh\u001b[2Ga\u0323\u0302\u001b[7Gẩu: "],
    ["비밀번호: ", "비밀xx\b\b번호: "], ["암호: ", "xx호: \r\u110b\u1161\u11b7"], ["Token: ", "Tokex\bn: "], ["Enter PIN: ", "Enter PxN: \r\u001b[7CI"], ["API key: ", "API kxy: \r\u001b[5Ce"]
  ])("knows %j drawn as %j, with wide letters, accents and other words", async (row, drawing) => {
    for (const [shown, whole, apart] of await readAsync(SCREENS.map(t => `${t}${START}${drawing}\u001b[7;30H`)))
      assert.deepEqual([shown.trimEnd().normalize(), whole, apart], [row.trimEnd().normalize(), true, true]);
  });

  it.each([
    "Nxme\b\b\bame: ", "Passx\bport: ", "Delete tokex\bn? [y/N]: ", "x: \rtoken", "Passx\bword", "Passx\u001b[S\bword: ", "Passx\u001b[M\u001b[5Gword: ", "Passx\u001bD\bword: ",
    "Passx\u000b\bword: ", "Passx\u001b[?6h\u001b[5Cword: ", "Passx\u001b[u\u001b[5Cword: ", "Passx\u001bE\u001b[4Cword: ", "Passx\u001bcword: ", "Passx\r\n\bword: ", "Passx\n\bword: "
  ])("sees none in %j, which the terminal shows as none", async drawing => {
    for (const [shown, whole, apart] of await readAsync(SCREENS.map(t => t + START + drawing))) {
      assert.doesNotMatch(shown, /password: $|token: $/iu);
      assert.deepEqual([whole, apart], [false, false]);
    }
  });

  it("holds the prompt until its line ends, and one of the other screen until something else is drawn there", () => {
    const prompt: string = `${START}Passx\bword: `;

    assert.deepEqual([[prompt, "\r\u001b[K"], [prompt, "***"], [prompt, "\r\n"], [prompt, "\r\nPlease wait: "]].map(t => Labels.asksAfter(t)), [true, true, false, false]);
    assert.deepEqual([[prompt], [prompt, "\u001b[9;1HWait"], [prompt, "\u001b[?1049l"], [prompt, "\u001b[?1049l\u001b[?1049h"]]
      .map(t => Labels.asksAfter(["\u001b[?1049h", ...t])), [true, false, false, false]);
  });

  it("takes a question drawn over for a prompt until it offers yes and no, and none where the row is only guessed", () => {
    const question: string = `${START}Delete tokex\bn?`;

    assert.deepEqual([[question], [question, " [y/N]: "], ["\u001b[7;1HPassx\bword? "], ["Delete tokex\u001b[7;12Hn?"], ["Delete tokex\u001b[7;12Hn: "]].map(t => Labels.asksAfter(t)),
      [true, false, true, false, true]);
  });

  it.each([
    ["at the end of its row", "Pass\u001b[8;1HWait\u001b[7;5Hword: "], ["glued to a word before it", "LoginPIx\bN: "], ["glued, after another row", "LoginP\u001b[8;1HWait\u001b[7;7HIN: "]
  ])("knows a prompt that goes on %s, as its row printed at once is", async (_name, drawing) => {
    const read: readonly (readonly [string, boolean, boolean])[] = await readAsync(SCREENS.map(t => t + START + drawing));

    for (const [index, [shown, whole, apart]] of read.entries())
      assert.deepEqual([whole, apart, Labels.asksAfter([(SCREENS[index] ?? String.empty) + START + shown])], [true, true, true], shown);
  });

  it("lets only its own row answer a question, and only a row that is guessed leave one out", () => {
    const question: string = `${START}Passx\bword? `;
    const deletion: string = `${START}Delete tokex\bn? `;

    assert.deepEqual([[question, "\u001b[8;1HWait", "\u001b[7;11H"], [question, "\u001b[8;1HGo on? [y/N]: "], [question, "\u001b[8;1H\u001b[1J"], [question, "\u001b[S"], [question, "\r\u001b[K"],
      ["Passx\bword? ", "\u001b[8;1HWait"], ["abc\u001b[7;1H", "\u001b[9;1HPassx\bword? "],
      [deletion, "\u001b[8;1HWait", "\u001b[7;15H[y/N]: "], [question, "\r\n"]].map(t => [Labels.asksAfter(t), Labels.asksAfter([t.join(String.empty)]), Labels.asksAfter([...t.join(String.empty)])]),
    [true, true, true, true, true, true, true, false, false].map(t => [t, t, t]));
  });

  it("takes yes and no for a question's answers in whatever pieces they are drawn over what the row held", () => {
    const start: string = `${START}${".".repeat(20)}\r`;
    const datas: readonly (readonly [string, string])[] = [["Delete tokex\bn?", " [y/N]: "], ["Delete tokex\bn", "? [y/N]: "], ["Delete tokex\bn? [y", "/N]: "], ["Passx\bword:", " [y/N]: "], ["Passx\bword?", " "]];

    assert.deepEqual(datas.map(([first, last]) => [[start + first + last], [start + first, last], [...start, ...first, ...last]].map(t => Labels.asksAfter(t))),
      [false, false, false, true, true].map(t => [t, t, t]));
  });

  it("keeps a question whose row was cleared until its own answers come, whatever else is drawn there with yes and no", () => {
    const question: string = `${START}Passx\bword?`;
    const deletion: string = `${START}Delete tokex\bn?`;
    const other: string = "Go ox\bn? [y/N]: ";
    const clears: readonly string[] = ["\r\u001b[K", "\u001b[2K\r", "\u001b[1K\r", "\r\u001b[20X", "\r\u001b[20P", "\r\u001b[J"];
    const datas: readonly (readonly string[])[] = [
      ...clears.flatMap(t => [[question, t, other], [deletion, t, other], [deletion, t, "Really delete tokex\bn? [y/N]: "]]),
      ...clears.map(t => [deletion, t, "Delete tokex\bn? [y/N]: "]), [deletion, "\r\u001b[K", other, "\r\n"]];

    assert.deepEqual(datas.map(t => [Labels.asksAfter(t), Labels.asksAfter([t.join(String.empty)]), Labels.asksAfter([...t.join(String.empty)])]),
      [...clears.flatMap(() => [true, true, true]), ...clears.map(() => false), false].map(t => [t, t, t]));
  });

  it("takes the yes and no of a cleared question that is printed anew in one go, and of no other question", () => {
    const deletion: string = `${START}Delete tokex\bn?`;
    const clears: readonly string[] = ["\r\u001b[K", "\u001b[2K\r", "\r\u001b[20P", "\r\u001b[J"];
    const redraws: readonly (readonly [string, boolean])[] = [["Delete token? [y/N]: ", false], ["Delete token? [ y / N ]: ", false], ["Delete token?", true], ["Go on? [y/N]: ", true],
      ["Really delete token? [y/N]: ", true], ["Delete token? [y/N]: Password? ", true]];
    const datas: readonly (readonly [string, string, boolean])[] = clears.flatMap(t => redraws.map(([text, asks]) => [deletion + t, text, asks] as const));

    assert.deepEqual(datas.map(([first, last]) => [[first + last], [first, last], [first, ...last], [...first, ...last]].map(t => Labels.asksAfter(t))), datas.map(([, , asks]) => [asks, asks, asks, asks]));
  });

  it("takes yes and no with any blanks in and around them for a question's answers, in whatever pieces they come", () => {
    const answers: readonly string[] = [" [ y / n ]: ", "  [  y  /  N  ]  ", "   (  yes  /  no  )?", "\t[\ty\t/\tn\t]"];
    const datas: readonly string[] = answers.map(t => `${START}Delete tokex\bn?${t}`);

    assert.deepEqual(datas.map(t => [Labels.asksAfter([t]), Labels.asksAfter([...t])]), answers.map(() => [false, false]));
  });

  it("knows a prompt drawn over in a row whose accent has no letter to sit on", () => {
    assert.equal(Labels.asksAfter([`\u001b[7;20H\u0301${START}Passx\bword: `]), true);
  });

  it("knows a prompt drawn over in a box, before the edge of the box", async () => {
    const drawing: string = `\u001b[?1049h\u001b[7;1H│                │\u001b[7;3HPassx\bword: `;

    assert.deepEqual(await readAsync([drawing]), [["│ Password: ", true, true]]);
  });

  it("knows a prompt drawn over at the end of a line longer than what it keeps, and after more rows than it keeps", () => {
    const length: number = Resources.drawnRowTrimLength;
    const long: string = `${"a ".repeat(length / 2 + 20)}Passx\bword: `;
    const rows: string = Array.from({ length: 100 }, (_, index) => `\u001b[${index + 1};1Hrow`).join(String.empty);

    assert.deepEqual([Labels.asksAfter([long]), Labels.asksAfter([long.slice(0, length - 20), ...long.slice(length - 20)]), Labels.asksAfter([`${rows}${START}\u001b[KPassx\bword: `])], [true, true, true]);
    assert.deepEqual([`${"a".repeat(3_000)}\r`, `${"a".repeat(3_000)}\u001b[1G`].map(t => Labels.asksAfter([`${t}Passx\bword: `])), [true, true]);
  });

  it("lets go of the prompt when the program that asked is over", () => {
    for (const prompt of [...SCREENS.map(t => `${t}${START}Passx\bword: `), `${START}Passx\bword? `, `${START}Passx\bword? \u001b[8;1HWait`])
      assert.deepEqual([Labels.asksAfter([prompt]), Labels.asksOnceOver(prompt), Labels.asksOnceRestarted(prompt)], [true, false, false]);
  });
});
