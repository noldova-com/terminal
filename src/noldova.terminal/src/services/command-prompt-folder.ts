/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalRunOutcome } from "@noldova/terminal.protocol";

import type { ICommandPromptFolderListener } from "../interfaces/i-command-prompt-folder-listener.ts";
import { CommandPromptReading } from "../models/command-prompt-reading.ts";
import type { CursorLine } from "../models/cursor-line.ts";
import { Resources } from "../resources.ts";
import type { ChangeSignal } from "./change-signal.ts";
import { CommandPromptState } from "./command-prompt-state.ts";
import { FailureText } from "./failure-text.ts";
import type { TerminalMirror } from "./terminal-mirror.ts";

export class CommandPromptFolder {
  private readonly mirror: TerminalMirror;
  private readonly changes: ChangeSignal;
  private readonly readFolderAsync: () => Promise<string | null>;
  private readonly isLocalAsync: (folder: string) => Promise<boolean>;
  private readonly listener: ICommandPromptFolderListener;
  private state: CommandPromptState = new CommandPromptState();
  private reading: CommandPromptReading | null = null;
  private lastFolder: string | null = null;
  private shell: number = 0;
  private outputs: number = 0;
  private inputs: number = 0;
  private enters: number = 0;
  private isReading: boolean = false;
  private isStale: boolean = false;
  private hasFailed: boolean = false;

  public constructor(mirror: TerminalMirror, changes: ChangeSignal, readFolderAsync: () => Promise<string | null>,
    isLocalAsync: (folder: string) => Promise<boolean>, listener: ICommandPromptFolderListener) {
    this.mirror = mirror;
    this.changes = changes;
    this.readFolderAsync = readFolderAsync;
    this.isLocalAsync = isLocalAsync;
    this.listener = listener;
  }

  public receive(): void {
    this.outputs++;
    this.isStale = true;
    if (!this.isReading)
      void this.followAsync();
  }

  public changeTitle(title: string): void {
    this.state.changeTitle(title);
  }

  public type(data: string): void {
    if (data.length === 0)
      return;
    const reading: CommandPromptReading | null = this.reading;
    this.state.type(data, reading?.outputs === this.outputs && reading.enters === this.enters ? reading : null);
    this.inputs++;
    if (Resources.lineBreaks.test(data))
      this.enters++;
  }

  public restart(): void {
    this.shell++;
    this.state = new CommandPromptState();
    this.reading = null;
    this.lastFolder = null;
  }

  public async typeLineAsync(isCleanStartAsync: () => Promise<boolean>, isEnded: () => boolean, write: () => void): Promise<TerminalRunOutcome> {
    const shell: number = this.shell;
    const deadline: number = Date.now() + Resources.integrationWaitMilliseconds;
    const isCleanStart: boolean = this.state.isFresh && await isCleanStartAsync();
    for (;;) {
      const inputs: number = this.inputs;
      const outputs: number = this.outputs;
      const reading: CommandPromptReading | null = await this.readAsync();
      if (Object.isNull(reading) || isEnded() || shell !== this.shell)
        return TerminalRunOutcome.Ended;
      const refusal: TerminalRunOutcome | null = this.state.findRefusal(reading, isCleanStart);
      if (Object.isNull(refusal) && inputs === this.inputs && outputs === this.outputs) {
        this.state.confirm();
        write();
        return TerminalRunOutcome.Typed;
      }
      const isStarting: boolean = this.state.isFresh && isCleanStart && refusal === TerminalRunOutcome.Busy;
      if (!Object.isNull(refusal) && !isStarting || Date.now() >= deadline)
        return refusal ?? TerminalRunOutcome.Busy;
      await this.changes.waitUntilAsync(isEnded, Resources.foregroundPollMilliseconds, new AbortController().signal);
    }
  }

  public async waitForFolderAsync(isEnded: () => boolean): Promise<string | null> {
    const shell: number = this.shell;
    await this.changes.waitUntilAsync(
      () => isEnded() || shell !== this.shell || this.state.isUnknown || !Object.isNull(this.state.returnedFolder),
      Resources.folderChangeWaitMilliseconds, new AbortController().signal);
    return this.state.returnedFolder;
  }

  private async followAsync(): Promise<void> {
    this.isReading = true;
    while (this.isStale) {
      this.isStale = false;
      try {
        const folder: string | null = (await this.readAsync())?.folder ?? null;
        if (!Object.isNull(folder))
          await this.reportAsync(folder);
      }
      catch (error: unknown) {
        if (!this.hasFailed)
          this.listener.onFailed(FailureText.read(error));
        this.hasFailed = true;
      }
    }
    this.isReading = false;
  }

  private async readAsync(): Promise<CommandPromptReading | null> {
    const shell: number = this.shell;
    const outputs: number = this.outputs;
    const enters: number = this.enters;
    const folder: string | null = await this.readFolderAsync();
    const line: CursorLine | null = await this.mirror.readCursorLineAsync();
    if (shell !== this.shell || Object.isNull(line))
      return null;
    const reading: CommandPromptReading = new CommandPromptReading(folder, line, outputs, enters);
    this.reading = reading;
    this.state.observe(reading);
    this.changes.notify();
    return reading;
  }

  private async reportAsync(folder: string): Promise<void> {
    if (folder === this.lastFolder)
      return;
    this.lastFolder = folder;
    const shell: number = this.shell;
    if (await this.isLocalAsync(folder) && shell === this.shell)
      this.listener.onMoved(folder);
  }
}
