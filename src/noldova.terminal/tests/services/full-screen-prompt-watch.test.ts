/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import type { Terminal } from "@xterm/headless";
import { describe, it } from "vitest";

import { Resources } from "../../src/resources.ts";
import { OutputLog } from "../../src/services/output-log.ts";
import { XtermHeadlessLoader } from "../../src/services/xterm-headless-loader.ts";
import { LINUX_PAM_PROMPTS } from "../fixtures/linux-pam-prompts.fixture.ts";

const ENTER: string = "\u001b[?1049h";
const LEAVE: string = "\u001b[?1049l";

class Screens {
  /** Whether each text asks right after it arrived. */
  public static ask(...texts: readonly string[]): readonly boolean[] {
    const log: OutputLog = new OutputLog();
    return texts.map(t => {
      log.append(t);
      return log.isAwaitingSecret;
    });
  }

  /** The texts whose last piece doesn't give the answer, whether the text comes whole or in single characters. */
  public static without(texts: readonly string[], answer: boolean): readonly string[] {
    return texts.filter(t => Screens.ask(t).at(-1) !== answer || Screens.ask(...t).at(-1) !== answer);
  }

  public static async isAlternateAsync(data: string): Promise<boolean> {
    const terminal: Terminal = XtermHeadlessLoader.createTerminal({ allowProposedApi: true, cols: 80, rows: 24 });
    await new Promise<void>(resolve => terminal.write(data, resolve));
    const isAlternate: boolean = terminal.buffer.active.type !== Resources.normalBufferType;
    terminal.dispose();
    return isAlternate;
  }
}

describe("FullScreenPromptWatch", () => {
  it("recognizes a prompt on the alternate screen in every language", () => {
    assert.deepEqual(Screens.without([...LINUX_PAM_PROMPTS, ...LINUX_PAM_PROMPTS.map(t => t.normalize("NFD")), "Enter token? ", "SSH key passphrase:",
      "Password for the wallet:", "\u001b[2J\u001b[5;3HPassword: \u001b[0m", "Save the password (y/n): "].map(t => `${ENTER}list\r\n${t}`), true), []);
  });

  it("follows what is drawn on the alternate screen", () => {
    assert.deepEqual(Screens.ask(ENTER, "Pass", "word", ": ", "\u001b[24;1H", "-- INSERT --", "\r\n", "code", "r:", "Password: x", "\r\nPassword:", "x"),
      [false, false, false, true, true, true, false, false, false, false, true, true]);
    assert.deepEqual(Screens.without(["token = 1", "Name: ", "the password", "Delete this token? [y/N]", "Delete this token? [y/N]: ", "Delete this token (y/n)? ", "Use the key (yes/no): ", "decoder: "].map(t => ENTER + t), false), []);
  });

  it("holds a prompt on either screen while the program draws a sign for each character, until its line ends", () => {
    for (const prompt of ["Password: ", "Password:", "Enter token? ", "パスワード：", "Passwort: ", "Password: ***", "Enter token? •"])
      for (const signs of [["*", "*", "\b \b", "**"], ["\u001b[5;13H•", "\u001b[24;1H1 character", "\u001b[5;14H•"], ["x", "x"], ["\r\u001b[K", "[hidden] 2"], ["\rPassword: *", "\r\u001b[KName: x"], ["\u001b]0;a\nb\u0007", "\u001b[1G> xx"], [" ", "[", "a"]]) {
        assert.deepEqual(Screens.ask(ENTER, prompt, ...signs, "\r\n").slice(1), [true, ...signs.map(() => true), false], JSON.stringify([prompt, signs]));
        assert.deepEqual(Screens.ask(prompt, ...signs, "\r\n"), [true, ...signs.map(() => true), false], JSON.stringify([prompt, signs]));
      }
  });

  it("finds a prompt on the alternate screen behind a long row, and one with many blanks after it", () => {
    const long: string = "x ".repeat(Resources.maximumSecretPromptLength);

    assert.deepEqual([Screens.ask(ENTER, long, "Password: "), Screens.ask(ENTER, "Password for ", long, ": "), Screens.ask(ENTER, "Password:", " ".repeat(long.length), " ")].map(t => t.at(-1)),
      [true, true, true]);
  });

  it("finds a prompt before any number of signs, whether they come with it or after it", () => {
    for (const count of [-1, 0, 1, 100_000].map(t => Resources.maximumSecretPromptLength + t))
      for (const signs of ["*".repeat(count), "• ".repeat(count), " ".repeat(count) + "*"]) {
        assert.deepEqual([Screens.ask(ENTER, `Password: ${signs}`), Screens.ask(ENTER, "Password: ", signs)].map(t => t.at(-1)), [true, true], `${signs.slice(0, 2)} ${count}`);
        assert.equal(Screens.ask(ENTER, `Name: ${signs}`).at(-1), false);
      }
  });

  it("keeps a prompt of the normal screen while the alternate one shows, and after it", () => {
    assert.deepEqual(Screens.ask("Password: ", ENTER, "list\r\n", "Name: ", LEAVE, "***", "\r\n"), [true, true, true, true, true, true, false]);
    assert.deepEqual(Screens.ask("Delete this token? ", ENTER, "a\n", LEAVE, "[y/N] "), [true, true, true, true, false]);
  });

  it("starts afresh from the first character after the alternate screen", () => {
    assert.deepEqual(Screens.ask(ENTER, "Password: ", `${LEAVE}Password: x`, "\r\n", `${ENTER}Token: ${LEAVE}`, ": ", "PIN: ", "***"),
      [false, true, true, false, false, false, true, true]);
  });

  it("starts afresh once the program is over, also when it left the alternate screen on", () => {
    const log: OutputLog = new OutputLog();
    const seen: boolean[] = [];

    log.append(`${ENTER}Password: `);
    log.endSecret();
    seen.push(log.isAwaitingSecret);
    log.append("Password: x");
    seen.push(log.isAwaitingSecret);

    assert.deepEqual(seen, [false, true]);
  });

  it.each([
    ENTER, "\u001b[?47h", "\u001b[?1047h", "\u009b?1049h", "\u001b[?25;1049h", "\u001b[?1049;25h", "\u001b[?01049h", "\u001b[?1049:1h", "\u001b[1049h", "\u001b[?10490h", "\u001b[?1:1049h",
    "\u001b[?1049\u0018h", "\u001b[?1049\u001ah", "\u001b[?1049\u001b[h", "\u001b[?1049$p", "\u001b[?1048h", "\u001b[?10\u000049h", "\u001b]0;\u001b[?1049h",
    "\u001b\u001b[?1049h", "\u001b\u0007[?1049h", "\u001b(\u001b[?1049h", `${ENTER}\u001b]0;\u001b[?1049l`, `${ENTER}\u001b]0;a\u009c\u001b[?1049l`, `${ENTER}\u001bPa\u0018\u001b[?1049l`,
    `${ENTER}${LEAVE}`, `${ENTER}\u001b[?47l`, `${ENTER}\u001b\u001b[?1049l`, `${ENTER}\u001b#\u0018\u001b[?1049l`,
    `${ENTER}\u001b[?2004;1047l`, `${ENTER}\u009b?1049l`, `${ENTER}\u001bc`, `${ENTER}\u001b[!p`, `${ENTER}\u001b[?25l`, `${ENTER}${ENTER}${LEAVE}`, `${ENTER}\u001b[?1049h\u001b[2J`
  ])("sees the screen the terminal is on after %j", async data => {
    assert.equal(Screens.ask(data, "\u0007Password: x").at(-1), !await Screens.isAlternateAsync(data));
  });

  it.each(["1;", ";", "1:2;"].flatMap(t => [31, 32].flatMap(count => [`\u001b[?${t.repeat(count)}1049h`, `${ENTER}\u001b[?${t.repeat(count)}1049l`])))(
    "reads as many modes of one sequence as the terminal does, in %j", async data => {
      assert.equal(Screens.ask(data, "\u0007Password: x").at(-1), !await Screens.isAlternateAsync(data));
    });

  it("takes a sequence too long to keep for no switch to the alternate screen, but for one back", () => {
    const long: string = "1;".repeat(Resources.maximumScreenSwitchLength);

    assert.deepEqual([Screens.ask(`\u001b[?${long}1049h`, "Password: x"), Screens.ask(`${ENTER}\u001b[?${long}1049l`, "Password: x")].map(t => t.at(-1)), [true, true]);
  });
});
