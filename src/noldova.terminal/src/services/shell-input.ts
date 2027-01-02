/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { HostedTerminal } from "../models/hosted-terminal.ts";
import type { ShellOptionsReply } from "../models/shell-options-reply.ts";

/**
 * What one request may type: only into the shell that runs when the request comes in. Every request that types takes it before it waits for anything, and types
 * through it alone. Once that shell is closed, restarted or reopened, it types nothing.
 */
export class ShellInput {
  public readonly terminal: HostedTerminal;
  private readonly period: number;

  public constructor(terminal: HostedTerminal) {
    this.terminal = terminal;
    this.period = terminal.session.inputPeriod;
  }

  /** Whether its shell still runs and takes what the request types. */
  public get isOpen(): boolean {
    return !this.terminal.session.hasExited && this.isCurrent;
  }

  /** Whether the terminal still has the shell it was taken for, also one that ended by itself. */
  public get isCurrent(): boolean {
    return this.terminal.session.takesInputOf(this.period);
  }

  public write(data: string, isKey: boolean = true, isPerson: boolean = false): void {
    this.terminal.session.write(data, this.period, isKey, isPerson);
  }

  public sendFolder(keys: string, folder: string): void {
    this.terminal.session.sendFolder(keys, folder, this.period);
  }

  public askOptionsAsync(keys: string): Promise<ShellOptionsReply> {
    return this.terminal.session.askOptionsAsync(keys, this.period);
  }
}
