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

import { Labels } from "../fixtures/labels.fixture.ts";

const SCREENS: readonly string[] = [String.empty, "\u001b[?1049h"];

describe("PromptWatch, next to a terminal", () => {
  it.each([
    "\u001b[7;1H", "\u001b[H", "\u001b[3;3f", "\u001b[2A", "\u001b[2B", "\u001b[3C", "\u001b[7D", "\u001b[E", "\u001b[F", "\u001b[20G", "\u001b[I", "\u001b[Z", "\u001b[10`", "\u001b[3a",
    "\u001b[2d", "\u001b[2e", "\u001b[r", "\u001b[u", "\u001b[L", "\u001b[M", "\u001b[S", "\u001b[T", "\u001b[1K", "\u001b[2K", "\u001b[1J", "\u001b[2J", "\u001bD", "\u001bE", "\u001bM", "\u001b8", "\u001bc",
    "\b\b\b\b\b\b\b", "\u000b", "\u000c", "\r", "\u001b[31m\u001b[7;1H\u001b[0m", "\u001b[?6h", "\u001b[?25;6l", "\u001b[?1048l", "\r\u001b[7;1H", "\r\u001b[A", "\r\t"
  ])("takes what follows for a new word where the terminal shows it apart, after %j", async placing => {
    const datas: readonly string[] = SCREENS.map(t => `${t}\u001b[5;5HLog${placing}key: `);

    for (const row of await Labels.showEachAsync(datas))
      assert.match(row, /(?<![a-z])key: $/iu);
    assert.deepEqual(datas.map(t => [Labels.asksAfter([t]), Labels.asksAfter([...t])]), datas.map(() => [true, true]));
  });

  it.each([
    String.empty, "\u001b[31m", "\u001b[0;1m", "\u001b[K", "\u001b[0J", "\u001b[?25h", "\u001b[4@", "\u001b[P", "\u001b[2X", "\u001b[1 q", "\u001b[?5A", "\u001b[>1u", "\u001b7", "\u001b=", "\u0007"
  ])("goes on with the word where the terminal shows it in one piece, after %j", async kept => {
    for (const screen of SCREENS) {
      const key: string = `${screen}\u001b[5;5HLog${kept}key: `;
      const password: string = `${screen}\u001b[5;5HPass${kept}word: `;

      assert.deepEqual((await Labels.showEachAsync([key, password])).map(t => t.trimStart()), ["Logkey: ", "Password: "]);
      assert.deepEqual([[key], [...key], [password], [...password]].map(t => Labels.asksAfter(t)), [false, false, true, true]);
    }
  });

  it.each(["Token", "PIN", "Key", "Code", "OTP", "2FA", "Tokens", "API key", "Password", "Passphrase"])("knows %s after another label, wherever the cursor is placed within it", async word => {
    const places: readonly (readonly number[])[] = [...Array.from({ length: word.length }, (_, index) => [index]), Array.from({ length: word.length }, (_, index) => index)];
    const datas: readonly string[] = SCREENS.flatMap(screen => places.map(cuts =>
      `${screen}Login${[...word].map((t, index) => (index === 0 || cuts.includes(index) ? `\u001b[7;${index + 1}H` : String.empty) + t).join(String.empty)}: `));

    assert.deepEqual(await Labels.showEachAsync(datas), datas.map(() => `${word}: `));
    for (const data of datas)
      assert.deepEqual([Labels.asksAfter([data]), Labels.asksAfter([...data])], [true, true], JSON.stringify(data));
  });

  it.each([
    ["Password: ", true], ["LoginPIN: ", true], ["Token: ", true], ["API key: ", true], ["Mật khẩu: ", true], ["Save the password: ", true],
    ["Name: ", false], ["Delete this token? [y/N]: ", false]
  ] as const)("gives the same answer for %j however its row is drawn: %s", async (row, isPrompt) => {
    const characters: readonly string[] = [...row];
    const drawings: string[] = [row, `${row}\r${row}`, `\r${row}`, characters.map((t, index) => `\u001b[${index + 1}G${t}`).join(String.empty),
      characters.map((t, index) => `\r${index > 0 ? `\u001b[${index}C` : String.empty}${t}`).join(String.empty)];
    for (let cut: number = 1; cut < row.length; cut++) {
      const ways: readonly string[] = [`\u001b[7;${cut + 1}H`, "\b\u001b[C", `\r\u001b[${cut + 1}G`, `\r\u001b[7;${cut + 1}H`, `\r\u001b[7;${cut + 1}f`, `\r\u001b[${cut}C`, `\r\u001b[${cut}a`,
        `\r\u001b[${cut + 1}\``, "\u001b7\r\u001b8", "\u001b[s\r\u001b[u", "\u001b[?1048h\r\u001b[?1048l", `\r\u001b[31m\r\u001b[A\u001b[B\u001b[${cut}C\u001b[K`,
        ...(cut % 8 === 0 ? ["\r" + "\t".repeat(cut / 8), "\r\u001b[1G" + "\t".repeat(cut / 8)] : [])];
      drawings.push(...ways.map(t => row.slice(0, cut) + t + row.slice(cut)));
    }
    const datas: readonly string[] = drawings.flatMap(t => SCREENS.map(u => `${u}\u001b[7;1H${t}`));
    const shown: readonly string[] = await Labels.showEachAsync(datas);

    assert.equal(shown.length, datas.length);
    assert.deepEqual(datas.filter((t, index) => shown[index] !== row || Labels.asksAfter([t]) !== isPrompt || Labels.asksAfter([...t]) !== isPrompt), []);
  });

  it("goes on with a prompt of the normal screen after the other one, also when a carriage return was the last thing there", async () => {
    const data: string = "\u001b[7;1HPass\u001b[?1049hlist\r\u001b[?1049lword: ";

    assert.equal(await Labels.showAsync(data), "Password: ");
    assert.deepEqual([Labels.asksAfter([data]), Labels.asksAfter([...data])], [true, true]);
  });
});
