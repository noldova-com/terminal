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

  it("knows a word that is drawn character by character, each one placed", () => {
    for (const screen of SCREENS) {
      const data: string = screen + [..."Password:"].map((t, index) => `\u001b[5;${index + 1}H${t}`).join(String.empty);

      assert.deepEqual([Labels.asksAfter([data]), Labels.asksAfter([...data])], [true, true]);
    }
  });
});
