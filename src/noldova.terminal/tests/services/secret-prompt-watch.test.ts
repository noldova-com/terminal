/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";
import { describe, it } from "vitest";

import { Resources } from "../../src/resources.ts";
import { OutputLog } from "../../src/services/output-log.ts";
import { LINUX_PAM_PROMPTS } from "../fixtures/linux-pam-prompts.fixture.ts";

const COMPOSED_BENGALI: string = "\u09aa\u09be\u09b8\u0993\u09df\u09be\u09b0\u09cd\u09a1: ";
const DECOMPOSED_BENGALI: string = "\u09aa\u09be\u09b8\u0993\u09af\u09bc\u09be\u09b0\u09cd\u09a1: ";

function asksAfter(...texts: readonly string[]): boolean {
  const log: OutputLog = new OutputLog();
  for (const text of texts)
    log.append(text);
  return log.isAwaitingSecret;
}

/** Whether the text asks at its end: whole, in single characters, and in two pieces cut at every place; both answers when they differ. */
function readAll(text: string): string {
  const pieces: readonly (readonly string[])[] = [[text], [...text], ...Array.from({ length: text.length - 1 }, (_, index) => [text.slice(0, index + 1), text.slice(index + 1)])];
  return [...new Set(pieces.map(t => asksAfter(...t)))].sort().join(" and ");
}

function without(texts: readonly string[], answer: boolean): readonly string[] {
  return texts.filter(t => readAll(t) !== String(answer));
}

describe("SecretPromptWatch", () => {
  it("knows the password prompt of Linux-PAM in every language, in whatever pieces it arrives", () => {
    assert.deepEqual(without([...LINUX_PAM_PROMPTS, ...LINUX_PAM_PROMPTS.map(t => t.normalize("NFD")), COMPOSED_BENGALI, DECOMPOSED_BENGALI], true), []);
    assert.notEqual(COMPOSED_BENGALI, DECOMPOSED_BENGALI);
  });

  it("knows prompts for other secrets, and takes no longer word for one of them", () => {
    assert.deepEqual(without(["Enter token: ", "Passcode:", "client secret? ", "Verification code: ", "One-time code for anna:", "2FA code: ", "OTP: ", "API key: ",
      "AWS access key ID?", "API_KEY: ", "Smartcard PIN: ", "Kennwort: ", "암호: "], true), []);
    assert.deepEqual(without(["Monkey: ", "Stopping? ", "Shopping list? ", "decoder: ", "Continue? ", "tokenizer: ", "keyword: ", "the token is set", "a token", "Name: ",
      "time: the token"], false), []);
  });

  it("holds a prompt whatever is drawn in its line, in whatever pieces that arrives, until a real line feed", () => {
    const drawn: readonly string[] = ["x", "\u25a0", "***", "*\b \b", "\r\u001b[K[hidden] 2", "\rName: ", "\u001b[1G> xx", "\u001b]0;a\nb\u0007", " (y/n)", "x [y/N] ", "\u25a0[y/n]"];

    assert.deepEqual(without(["Password: ", "Passphrase\u17d6 ", "\u5bc6\u7801\uff1a"].flatMap(prompt => drawn.map(t => prompt + t)), true), []);
    assert.deepEqual(without(["\n", "\r\n", "***\r\nName: "].map(t => `Password: ${t}`), false), []);
  });

  it("takes no question that itself offers yes and no for a prompt, also when it is drawn again", () => {
    assert.deepEqual(without(["Delete this token? [y/N]", "Delete this token? [y/N]: ", "Delete this token (y/n)? ", "Save the password? (yes/no) ", "Enter the code? (yes/no): ", "Use the key [ Yes / No ] ?",
      "Delete this token? (Y/n) y", "Delete this token? [y/N] \rDelete this token? [y/N] ", "Delete this token? [y/N] \r\u001b[Kdone "], false), []);
  });

  it("keeps a question for a prompt when the answers are not whole, not its own, or not only yes and no", () => {
    assert.deepEqual(without(["Delete this token? ", "Delete this token? [y/N", "Delete this token? [y/N)", "Token (y/n/other): ", "Password [y/N): ", "Passphrase? * [y/n]",
      "Passphrase? \r[y/n]", "Token? \rhidden", "Delete this token? [y/N] Password: ", "Save the key (y/n)? y Passphrase? "], true), []);
  });

  it("starts afresh once the program is over, with the log's text kept", () => {
    const log: OutputLog = new OutputLog();
    const seen: boolean[] = [];

    log.append("Password: ");
    log.endSecret();
    for (const text of ["Name: ", "anna\r\n", "Pass", "word: "]) {
      log.append(text);
      seen.push(log.isAwaitingSecret);
    }

    assert.deepEqual(seen, [false, false, false, true]);
    assert.equal(log.readRange(0, log.endOffset), "Password: Name: anna\nPassword: ");
  });

  it("finds a prompt at the end of a line that is longer than what it keeps, and one whose colon comes long after its word", () => {
    const long: string = "x ".repeat(Resources.maximumSecretPromptLength);

    assert.deepEqual([asksAfter(long, "Pass", "word", ": "), asksAfter("Password for ", long, ": "), asksAfter(`Password for ${long}: `), asksAfter(long, ": ")],
      [true, true, true, false]);
  });
});
