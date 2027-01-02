/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ForegroundProcess } from "@noldova/desktop.runtime";

import { StartedShellNotEndedException } from "../exceptions/started-shell-not-ended.exception.ts";
import type { IDisposable } from "../interfaces/i-disposable.ts";
import type { IPtyExitEvent } from "../interfaces/i-pty-exit-event.ts";
import type { IPtyProcess } from "../interfaces/i-pty-process.ts";

export class DeferredPtyProcess implements IPtyProcess {
  private readonly dataListeners: Set<(data: string) => void> = new Set();
  private readonly exitListeners: Set<(event: IPtyExitEvent) => void> = new Set();
  private readonly startProcessAsync: (columns: number, rows: number) => Promise<IPtyProcess>;
  private readonly failed: (error: unknown) => void;
  private process: IPtyProcess | undefined;
  private starting: Promise<void> | undefined;
  private columns: number;
  private rows: number;
  private isPaused: boolean = false;
  private isEnded: boolean = false;
  private hasExited: boolean = false;
  private hasFailed: boolean = false;
  private readonly earlyInput: string[] = [];
  private typeEarly: ((data: string, failed: (error: unknown) => void) => void) | null = null;

  /** `failed` hears why the shell didn't start, or why it was ended while it did, and why that end failed. */
  public constructor(startProcessAsync: (columns: number, rows: number) => Promise<IPtyProcess>, columns: number, rows: number, failed: (error: unknown) => void) {
    this.startProcessAsync = startProcessAsync;
    this.failed = failed;
    this.columns = columns;
    this.rows = rows;
    this.process = undefined;
    this.starting = undefined;
  }

  public get hasStarted(): boolean {
    return !Object.isUndefined(this.starting);
  }

  public get pid(): number | null {
    return this.process?.pid ?? null;
  }

  public get isEndForced(): boolean {
    return this.process?.isEndForced ?? false;
  }

  public get isLasting(): boolean {
    return this.process?.isLasting ?? false;
  }

  public get isKeepingInput(): boolean {
    return !Object.isNull(this.typeEarly) && !this.hasFailed;
  }

  public onData(listener: (data: string) => void): IDisposable {
    this.dataListeners.add(listener);
    return { dispose: () => this.dataListeners.delete(listener) };
  }

  public onExit(listener: (event: IPtyExitEvent) => void): IDisposable {
    this.exitListeners.add(listener);
    return { dispose: () => this.exitListeners.delete(listener) };
  }

  /**
   * Keeps what is written before the shell runs, and gives it to `type`, in order, once it does. Without this it is dropped. `type` may write it later, and
   * tells `failed` when the shell doesn't take it: the shell may then have a part of a line, so it is ended and gets no more input.
   */
  public keepInput(type: (data: string, failed: (error: unknown) => void) => void): void {
    this.typeEarly = type;
  }

  public write(data: string): void {
    if (this.hasFailed)
      return;
    if (Object.isNull(this.typeEarly))
      this.process?.write(data);
    else
      this.earlyInput.push(data);
  }

  public dropInput(): void {
    this.typeEarly = null;
    this.earlyInput.length = 0;
  }

  public resize(columns: number, rows: number): void {
    this.columns = columns;
    this.rows = rows;
    if (!this.hasFailed)
      this.process?.resize(columns, rows);
  }

  public pause(): void {
    this.isPaused = true;
    this.process?.pause();
  }

  public resume(): void {
    this.isPaused = false;
    this.process?.resume();
  }

  public readForegroundProcessAsync(): Promise<ForegroundProcess | null> {
    return this.process?.readForegroundProcessAsync() ?? Promise.resolve(null);
  }

  public readCommandPromptFolderAsync(): Promise<string | null> {
    return this.process?.readCommandPromptFolderAsync() ?? Promise.resolve(null);
  }

  public async endAsync(): Promise<boolean> {
    this.isEnded = true;
    this.dropInput();
    await this.starting;
    if (!Object.isUndefined(this.process))
      return this.process.endAsync();
    this.exit({ exitCode: undefined });
    return true;
  }

  public start(): void {
    if (Object.isUndefined(this.starting) && !this.isEnded)
      this.starting = this.startAsync(this.columns, this.rows);
  }

  private async startAsync(columns: number, rows: number): Promise<void> {
    let process: IPtyProcess;
    try {
      process = await this.startProcessAsync(columns, rows);
    }
    catch (error: unknown) {
      this.failed(error);
      this.exit({ exitCode: undefined });
      return;
    }
    // Set first, so that an end reaches the shell also when a step below fails.
    this.process = process;
    try {
      process.onData(t => {
        for (const listener of this.dataListeners)
          listener(t);
      });
      process.onExit(t => this.exit(t));
      if (this.isPaused)
        process.pause();
      if (this.columns !== columns || this.rows !== rows)
        process.resize(this.columns, this.rows);
      // Output that came before the listener is passed on in a microtask, and may ask for the cursor's place, which holds the keys.
      await Promise.resolve();
      this.typeKept(process);
    }
    catch (error: unknown) {
      this.failStart(process, error);
    }
  }

  /** Comes once: after it nothing more is written, so nothing more can fail. */
  private failStart(process: IPtyProcess, error: unknown): void {
    this.hasFailed = true;
    this.dropInput();
    this.failed(error);
    void this.endFailedAsync(process).catch((endError: unknown) => this.failed(endError));
  }

  private async endFailedAsync(process: IPtyProcess): Promise<void> {
    if (!await process.endAsync())
      throw new StartedShellNotEndedException(process.pid, process.isEndForced);
  }

  private typeKept(process: IPtyProcess): void {
    const type: ((data: string, failed: (error: unknown) => void) => void) | null = this.typeEarly;
    this.typeEarly = null;
    if (!Object.isNull(type))
      for (const data of this.earlyInput.splice(0))
        type(data, t => this.failStart(process, t));
  }

  private exit(event: IPtyExitEvent): void {
    if (this.hasExited)
      return;
    this.hasExited = true;
    this.dropInput();
    for (const listener of this.exitListeners)
      listener(event);
  }
}
