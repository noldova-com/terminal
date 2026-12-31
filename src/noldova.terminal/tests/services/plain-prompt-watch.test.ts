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

/** A line that counts as a prompt for a secret, whatever else the log makes of it. */
const PLAIN_PROMPT: RegExp = /(?:password|passphrase|pin)[^\n]*:\s*$/iu;

const TEXTS: readonly string[] = [
  "Password: ", "Password:", "[sudo] password for a: ", "\nEnter passphrase for key '/k':", "Password: ok\nPassword: ", "one\r\nPIN: ", "Enter PIN for 'token': ",
  "Login\u001b[7;1HPIN: ", "LoginPIN: ", "Smartcardpin:", "Stopping: ", "Shopping list: ", "PASSWORD FOR DB:   ", "Pass\u001b[31mword\u001b[0m: ", "Password:\u001b[24;1H",
  "Save the password? [y/N]: ", "Save the password (y/n): ", "Save the passphrase? (yes/no):", "Delete the PIN? [Y/n] : ", "Password (again) [y/N]: ", "Password? [y/N]\u001b[9;1HName: ",
  "Password\rPassword: ", "\u001b[2J\u001b[5;3HPassword: \u001b[0m", `Password for ${"x ".repeat(2_000)}: `, `${"x ".repeat(2_000)}password: `, "\u001b]0;title\u0007Password: "
];

function lastAfter(texts: readonly string[]): boolean {
  const log: OutputLog = new OutputLog();
  for (const text of texts)
    log.append(text);
  return log.isAwaitingSecret;
}

function lastLine(data: string): string {
  const log: OutputLog = new OutputLog();
  log.append(data);
  const text: string = log.readRange(0, log.endOffset);
  return text.slice(text.lastIndexOf("\n") + 1);
}

/** Every character alone, or for a very long text pieces of it. */
function piecesOf(text: string): readonly string[] {
  return text.match(text.length > 1_000 ? /.{1,37}/gsu : /./gsu) ?? [];
}

describe("PlainPromptWatch", () => {
  it.each([["normal", String.empty], ["alternate", "\u001b[?1049h"]])("takes every plain password prompt for one on the %s screen, in whatever pieces it arrives", (_name, screen) => {
    const datas: readonly string[] = TEXTS.map(t => screen + t);

    assert.deepEqual(datas.filter(t => !PLAIN_PROMPT.test(lastLine(t))), []);
    assert.deepEqual(datas.filter(t => !lastAfter([t]) || !lastAfter(piecesOf(t)) || !lastAfter([t.slice(0, t.length / 2), t.slice(t.length / 2)])), []);
  });

  it("agrees with the plain rule after every character", () => {
    const missed: string[] = [];
    for (const data of TEXTS.filter(t => t.length < 100)) {
      const log: OutputLog = new OutputLog();
      for (const [index, character] of [...data].entries()) {
        log.append(character);
        if (PLAIN_PROMPT.test(lastLine(data.slice(0, index + 1))) && !log.isAwaitingSecret)
          missed.push(data.slice(0, index + 1));
      }
    }

    assert.deepEqual(missed, []);
  });

  it("lets go of a question about a password that offers yes and no once it is answered", () => {
    const texts: readonly string[] = ["Save the password? [y/N]: ", "y", "\r\n"];

    assert.deepEqual(texts.map((_t, index) => lastAfter(texts.slice(0, index + 1))), [true, false, false]);
  });
});
