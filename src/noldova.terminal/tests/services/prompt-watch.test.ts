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

import { OutputLog } from "../../src/services/output-log.ts";
import { Labels } from "../fixtures/labels.fixture.ts";

const SCREENS: readonly string[] = [String.empty, "\u001b[?1049h"];

describe("PromptWatch", () => {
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

  it.each([0, 1, 9, 10, 99, 100, 2_000])("takes a question for none with %i blanks before, within and after its answers, wherever the cursor is placed", blanks => {
    const held: string[] = [];
    const parts: readonly string[] = ["Delete this token?", "[", "y", "/", "n", "]", ": "];
    for (const move of [String.empty, "\u001b[7;9H", "\u001b[7;9H\u001b[7;9H"])
      for (let gap: number = 1; gap < parts.length; gap++)
        for (const placed of [0, Math.floor(blanks / 2), blanks])
          for (const screen of SCREENS) {
            const start: string = `${screen}${parts.slice(0, gap).join(String.empty)}${" ".repeat(placed)}`;
            const end: string = `${" ".repeat(blanks - placed)}${parts.slice(gap).join(String.empty)}`;
            // Two thousand blanks come one at a time in the next test, since that takes long.
            const pieces: readonly string[] = (start + move + end).match(blanks > 100 ? /.{1,97}/gsu : /./gsu) ?? [];
            if ([[start + move + end], [start, move, end], pieces].some(t => Labels.asksAfter(t)))
              held.push(`${JSON.stringify(screen + move)} at ${gap}, ${placed}`);
          }

    assert.deepEqual(held, []);
  });

  it("takes a question for none with two thousand blanks that arrive one at a time, at each place of its answers", () => {
    const parts: readonly string[] = ["Delete this token?", "[", "y", "/", "n", "]", ": "];
    const blanks: string = `${" ".repeat(1_000)}\u001b[7;9H\u001b[7;9H${" ".repeat(1_000)}`;
    const held: string[] = [];
    for (let gap: number = 1; gap < parts.length; gap++)
      for (const screen of SCREENS)
        if (Labels.asksAfter([...screen + parts.slice(0, gap).join(String.empty) + blanks + parts.slice(gap).join(String.empty)]))
          held.push(`${JSON.stringify(screen)} at ${gap}`);

    assert.deepEqual(held, []);
  });

  it("keeps what it holds of a line short, however often the cursor is placed", () => {
    const placed: string = "\u001b[7;9H".repeat(10_000);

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
