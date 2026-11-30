/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { TerminalEndedException } from "../exceptions/terminal-ended.exception.ts";
import type { ITerminalWriteOptions } from "../interfaces/i-terminal-write-options.ts";
import type { TerminalEnd } from "./terminal-end.ts";

export class LaunchedTerminal {
  private readonly closeTabAsync: () => Promise<void>;
  private readonly writeTextAsync: (text: string, isEnter: boolean) => Promise<void>;
  private hasEnded: boolean = false;
  private closing: Promise<void> | null = null;

  public readonly sessionId: string;
  public readonly ended: Promise<TerminalEnd>;
  public readonly commandEnded: Promise<number | null>;

  public constructor(sessionId: string, ended: Promise<TerminalEnd>, closeTabAsync: () => Promise<void> = () => Promise.resolve(),
    commandEnded: Promise<number | null> = ended.then(() => null), writeTextAsync: (text: string, isEnter: boolean) => Promise<void> = () => Promise.resolve()) {
    this.sessionId = sessionId;
    this.ended = ended;
    this.commandEnded = commandEnded;
    this.closeTabAsync = closeTabAsync;
    this.writeTextAsync = writeTextAsync;
    void ended.then(() => {
      this.hasEnded = true;
    });
  }

  public closeAsync(): Promise<void> {
    if (this.hasEnded)
      return Promise.resolve();
    this.closing ??= this.closeTabAsync();
    return this.closing;
  }

  public async writeAsync(text: string, options: ITerminalWriteOptions = {}): Promise<void> {
    if (this.hasEnded)
      throw new TerminalEndedException(this.sessionId);
    await this.writeTextAsync(text, options.enter === true);
  }
}
