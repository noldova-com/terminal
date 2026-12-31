/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import type { IBuffer, Terminal } from "@xterm/headless";
import { describe, it } from "vitest";

import { OutputLog } from "../../src/services/output-log.ts";
import { XtermHeadlessLoader } from "../../src/services/xterm-headless-loader.ts";

const SCREENS: readonly string[] = [String.empty, "\u001b[?1049h"];

class Labels {
  public static asksAfter(texts: readonly string[]): boolean {
    const log: OutputLog = new OutputLog();
    for (const text of texts)
      log.append(text);
    return log.isAwaitingSecret;
  }

  /** What the terminal shows in the cursor's row, up to the cursor. */
  public static async showAsync(data: string): Promise<string> {
    const terminal: Terminal = XtermHeadlessLoader.createTerminal({ allowProposedApi: true, cols: 80, rows: 24 });
    await new Promise<void>(resolve => terminal.write(data, resolve));
    const { baseY, cursorX, cursorY }: IBuffer = terminal.buffer.active;
    const row: string = terminal.buffer.active.getLine(baseY + cursorY)?.translateToString(false, 0, cursorX) ?? String.empty;
    terminal.dispose();
    return row;
  }
}

describe("PromptWatch", () => {
  it.each([
    "\u001b[7;1H", "\u001b[H", "\u001b[3;3f", "\u001b[2A", "\u001b[2B", "\u001b[3C", "\u001b[7D", "\u001b[E", "\u001b[F", "\u001b[20G", "\u001b[I", "\u001b[Z", "\u001b[10`", "\u001b[3a",
    "\u001b[2d", "\u001b[2e", "\u001b[r", "\u001b[u", "\u001b[L", "\u001b[M", "\u001b[S", "\u001b[T", "\u001b[1K", "\u001b[2K", "\u001b[1J", "\u001b[2J", "\u001bD", "\u001bE", "\u001bM", "\u001b8", "\u001bc",
    "\b\b\b\b\b\b\b", "\u000b", "\u000c", "\r", "\u001b[31m\u001b[7;1H\u001b[0m"
  ])("takes what follows for a new word where the terminal shows it apart, after %j", async placing => {
    for (const screen of SCREENS) {
      const data: string = `${screen}\u001b[5;5HLog${placing}key: `;

      assert.match(await Labels.showAsync(data), /(?<![a-z])key: $/iu);
      assert.deepEqual([Labels.asksAfter([data]), Labels.asksAfter([...data])], [true, true]);
    }
  });

  it.each([
    String.empty, "\u001b[31m", "\u001b[0;1m", "\u001b[K", "\u001b[0J", "\u001b[?25h", "\u001b[4@", "\u001b[P", "\u001b[2X", "\u001b[1 q", "\u001b[?5A", "\u001b[>1u", "\u001b7", "\u001b=", "\u0007"
  ])("goes on with the word where the terminal shows it in one piece, after %j", async kept => {
    for (const screen of SCREENS) {
      const key: string = `${screen}\u001b[5;5HLog${kept}key: `;
      const password: string = `${screen}\u001b[5;5HPass${kept}word: `;

      assert.deepEqual([await Labels.showAsync(key), await Labels.showAsync(password)].map(t => t.trimStart()), ["Logkey: ", "Password: "]);
      assert.deepEqual([[key], [...key], [password], [...password]].map(t => Labels.asksAfter(t)), [false, false, true, true]);
    }
  });

  it.each(["Token", "PIN", "Key", "Code", "OTP", "2FA", "Tokens", "API key", "Password", "Passphrase"])("knows %s after another label, wherever the cursor is placed within it", async word => {
    const places: readonly (readonly number[])[] = [...Array.from({ length: word.length }, (_, index) => [index]), Array.from({ length: word.length }, (_, index) => index)];
    for (const screen of SCREENS)
      for (const cuts of places) {
        const drawn: string = [...word].map((t, index) => (index === 0 || cuts.includes(index) ? `\u001b[7;${index + 1}H` : String.empty) + t).join(String.empty);
        const data: string = `${screen}Login${drawn}: `;

        assert.equal(await Labels.showAsync(data), `${word}: `);
        assert.deepEqual([Labels.asksAfter([data]), Labels.asksAfter([...data])], [true, true], JSON.stringify(data));
      }
  });

  it.each(["Mot de passe", "Mật khẩu", "Kata Sandi", "Şifrə", "パスワード"])("knows %s with every character placed, its blanks drawn or passed over", word => {
    for (const screen of SCREENS)
      for (const isDrawn of [true, false]) {
        const drawn: string = [...word].map((t, index) => (t === " " && !isDrawn ? String.empty : `\u001b[7;${index + 1}H${t}`)).join(String.empty);

        assert.deepEqual([[`${screen}Login${drawn}: `], [...`${screen}Login${drawn}: `]].map(t => Labels.asksAfter(t)), [true, true]);
      }
  });

  it.each(["mật khẩu", "mot de passe", "Şifrə", "contraseña", "비밀번호", "パスワード", "পাসওয়ার্ড"])("knows %s composed and decomposed, with the cursor placed at each place and at every one, once and twice", word => {
    const missed: string[] = [];
    for (const text of [word.normalize("NFC"), word.normalize("NFD")]) {
      const characters: readonly string[] = [...text];
      const blanks: readonly number[] = [...characters.keys()].filter(t => characters[t] === " ");
      for (const move of ["\u001b[7;9H", "\u001b[7;9H\u001b[7;9H"])
        for (const cuts of [...[...characters.keys()].map(t => [0, t, ...blanks]), [...characters.keys()]])
          for (const screen of SCREENS) {
            // A gap the cursor passes over stands for the blank.
            const drawn: string = characters.map((t, index) => (cuts.includes(index) ? move : String.empty) + (t === " " ? String.empty : t)).join(String.empty);
            const data: string = `${screen}Login${drawn}: `;
            if (!Labels.asksAfter([data]) || !Labels.asksAfter([...data]))
              missed.push(data);
          }
    }

    assert.deepEqual(missed, []);
  });

  it.each(["yes/no", "y/n", "Yes / No"])("takes a question for none with the cursor placed anywhere within its answers %s", answers => {
    const held: string[] = [];
    for (const move of ["\u001b[7;9H", "\u001b[7;9H\u001b[7;9H"])
      for (let cut: number = 0; cut <= answers.length + 2; cut++)
        for (const [start, end] of [["[", "]"], ["(", ")"]] as const)
          for (const screen of SCREENS) {
            const offered: string = start + answers + end;
            const data: string = `${screen}Delete this token? ${offered.slice(0, cut)}${move}${offered.slice(cut)}: `;
            if (Labels.asksAfter([data]) || Labels.asksAfter([...data]))
              held.push(data);
          }

    assert.deepEqual(held, []);
  });

  it("keeps what it holds of a line short, however often the cursor is placed", () => {
    const placed: string = "\u001b[7;9H".repeat(20_000);

    assert.deepEqual(SCREENS.map(t => [Labels.asksAfter([`${t}Log`, placed, "To", placed, placed, "ken", placed, ": "]), Labels.asksAfter([`${t}Log`, placed, "To", placed, "ny: "])]),
      [[true, false], [true, false]]);
  });

  it.each(["LoginPIN: ", "Login\u001b[7;1HTo\u001b[7;3Hken: ", "Login\u001b[7;1HP\u001b[7;2HIN: ", "Smartcardpin:", "Login\u001b[7;1HPass\u001b[7;5Hword: "])(
    "holds %j on the normal screen while something is drawn for what is typed, until its line ends", prompt => {
      const log: OutputLog = new OutputLog();
      const seen: boolean[] = [];
      for (const text of [prompt, "*", "\u25a0*", "\b \b", "\u001b[8;1Hx", "\r\u001b[K[hidden]", "\r\n", "Name: "]) {
        log.append(text);
        seen.push(log.isAwaitingSecret);
      }

      assert.deepEqual(seen, [true, true, true, true, true, true, false, false]);
      assert.deepEqual([Labels.asksAfter([`${prompt}***`]), Labels.asksAfter([...`${prompt}***`])], [true, true]);
    });

  it("lets go of a question that offers yes and no once it is answered, also when its word is part of another one", () => {
    const answered: readonly string[] = ["Stop pinging? [y/N]: y", "Use the mapping (y/n): y", "Save the PIN? [y/N]: y", "Save the password? [y/N]: y", "Delete\u001b[7;1HTo\u001b[7;3Hken?\u001b[7;8H[y/N]\u001b[7;14H: y"];

    assert.deepEqual(answered.filter(t => Labels.asksAfter([t]) || Labels.asksAfter([...t])), []);
    assert.deepEqual(["Stop pinging? ", "Is this your opinion? "].filter(t => Labels.asksAfter([t]) || Labels.asksAfter([...t])), []);
  });
});
