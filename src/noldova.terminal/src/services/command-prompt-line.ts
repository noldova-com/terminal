/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalInputStart } from "@noldova/terminal.protocol";

import type { ICommandPromptLineListener } from "../interfaces/i-command-prompt-line-listener.ts";
import { Resources } from "../resources.ts";
import { FailureText } from "./failure-text.ts";
import type { TerminalMirror } from "./terminal-mirror.ts";

export class CommandPromptLine {
  private readonly mirror: TerminalMirror;
  private readonly readFolderAsync: () => Promise<string | null>;
  private readonly listener: ICommandPromptLineListener;
  private line: number = 0;
  private isRead: boolean = false;
  private isKnown: boolean = false;
  private isEntering: boolean = false;
  private hasFailed: boolean = false;

  public constructor(mirror: TerminalMirror, readFolderAsync: () => Promise<string | null>, listener: ICommandPromptLineListener) {
    this.mirror = mirror;
    this.readFolderAsync = readFolderAsync;
    this.listener = listener;
  }

  public type(data: string, isPerson: boolean): void {
    if (Resources.commandPromptLineEnd.test(data))
      this.leave(data.includes(Resources.enterKey));
    else if (isPerson && !this.isRead && !this.isEntering) {
      this.isRead = true;
      void this.findAsync(this.line);
    }
  }

  public stop(): void {
    this.line++;
    this.isKnown = false;
  }

  private leave(isEntered: boolean): void {
    const wasKnown: boolean = this.isKnown;
    this.stop();
    this.isRead = false;
    if (!wasKnown)
      return;
    this.listener.onEnding();
    if (isEntered)
      void this.enterAsync();
    else
      void this.mirror.endInput();
  }

  private async findAsync(line: number): Promise<void> {
    try {
      const folder: string | null = await this.readFolderAsync();
      if (Object.isNull(folder) || line !== this.line)
        return;
      const start: TerminalInputStart | null = await this.mirror.findInputAsync(folder + Resources.commandPromptEnd);
      if (Object.isNull(start))
        return;
      if (line !== this.line) {
        void this.mirror.endInput();
        return;
      }
      this.isKnown = true;
      this.listener.onFound(start);
    }
    catch (error: unknown) {
      if (!this.hasFailed)
        this.listener.onFailed(FailureText.read(error));
      this.hasFailed = true;
    }
  }

  private async enterAsync(): Promise<void> {
    this.isEntering = true;
    const keep: (command: string) => void = this.listener.onEntering();
    const command: string | null = await this.mirror.enterInputAsync();
    this.isEntering = false;
    void this.mirror.endInput();
    if (!Object.isNull(command))
      keep(command);
  }
}
