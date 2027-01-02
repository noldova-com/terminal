/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ForegroundProcess } from "@noldova/desktop.runtime";

import type { IDisposable } from "../../src/interfaces/i-disposable.ts";
import type { IPtyProcess } from "../../src/interfaces/i-pty-process.ts";
import { FakePtyHandle } from "./fake-pty-handle.fixture.ts";

export class FakePtyProcess extends FakePtyHandle implements IPtyProcess {
  private hasExited: boolean = false;
  public ends: number = 0;
  public isEndable: boolean = true;
  public isEndForced: boolean = false;
  public isLasting: boolean = false;
  public onEnded: (() => void) | null = null;
  public isKeepingInput: boolean = false;
  public foregroundProcessGroup: number | null = null;
  public isForegroundShellCopy: boolean = false;
  public commandPromptFolder: string | null = null;
  public folderReads: number = 0;
  /** Output from before anyone listened, which the first listener gets in a microtask, as Desktop's terminal passes it on. */
  public early: string | null = null;

  public override onData(listener: (data: string) => void): IDisposable {
    const registration: IDisposable = super.onData(listener);
    const early: string | null = this.early;
    this.early = null;
    if (!Object.isNull(early))
      queueMicrotask(() => listener(early));
    return registration;
  }

  public override exit(exitCode: number | undefined, signal?: number): void {
    this.hasExited = true;
    super.exit(exitCode, signal);
  }

  public exitIfRunning(): void {
    if (!this.hasExited)
      this.exit(0);
  }

  public readForegroundProcessAsync(): Promise<ForegroundProcess | null> {
    const group: number | null = this.foregroundProcessGroup;
    if (Object.isNull(group))
      return Promise.resolve(null);
    const isShell: boolean = this.isForegroundShellCopy || group === this.pid;
    return Promise.resolve(new ForegroundProcess(group, isShell ? "/bin/bash" : "/usr/bin/make", isShell ? "bash" : "make", "/bin/bash", "bash"));
  }

  public async readCommandPromptFolderAsync(): Promise<string | null> {
    this.folderReads++;
    return await Promise.resolve(this.commandPromptFolder);
  }

  public endAsync(): Promise<boolean> {
    this.ends++;
    if (!this.hasExited && this.isEndable)
      this.exit(0, 1);
    if (this.hasExited)
      this.onEnded?.();
    return Promise.resolve(this.hasExited);
  }
}
