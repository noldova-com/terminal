/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IBuffer, Terminal } from "@xterm/headless";

import { OutputLog } from "../../src/services/output-log.ts";
import { XtermHeadlessLoader } from "../../src/services/xterm-headless-loader.ts";

/** What a prompt watch and a terminal make of the same text. */
export class Labels {
  private static readonly terminal: Terminal = XtermHeadlessLoader.createTerminal({ allowProposedApi: true, cols: 80, rows: 24 });

  public static asksAfter(texts: readonly string[]): boolean {
    const log: OutputLog = new OutputLog();
    for (const text of texts)
      log.append(text);
    return log.isAwaitingSecret;
  }

  /** Whether the text still asks once the program that printed it is over. */
  public static asksOnceOver(text: string): boolean {
    const log: OutputLog = new OutputLog();
    log.append(text);
    log.endSecret();
    return log.isAwaitingSecret;
  }

  /** Whether the text still asks once another program prints. */
  public static asksOnceRestarted(text: string): boolean {
    const log: OutputLog = new OutputLog();
    log.append(text);
    log.restart();
    return log.isAwaitingSecret;
  }

  /** What the terminal shows in the cursor's row, up to the cursor. */
  public static async showAsync(data: string): Promise<string> {
    return (await Labels.showEachAsync([data]))[0] ?? String.empty;
  }

  /** The same for each of the texts, on a terminal that starts afresh for it. All are written at once, since waiting for each one takes long. */
  public static async showEachAsync(datas: readonly string[]): Promise<readonly string[]> {
    const rows: string[] = [];
    await Promise.all(datas.map(t => new Promise<void>(resolve => Labels.terminal.write(`\u001bc${t}`, () => {
      rows.push(Labels.readRow());
      resolve();
    }))));
    return rows;
  }

  private static readRow(): string {
    const { baseY, cursorX, cursorY }: IBuffer = Labels.terminal.buffer.active;
    return Labels.terminal.buffer.active.getLine(baseY + cursorY)?.translateToString(false, 0, cursorX) ?? String.empty;
  }
}
