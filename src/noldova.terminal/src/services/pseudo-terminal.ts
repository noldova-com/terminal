/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ForegroundProcess } from "@noldova/desktop.runtime";
import type { TerminalSize } from "@noldova/terminal.protocol";

import type { IPseudoTerminalListener } from "../interfaces/i-pseudo-terminal-listener.ts";
import type { IPtyExitEvent } from "../interfaces/i-pty-exit-event.ts";
import type { IPtyProcess } from "../interfaces/i-pty-process.ts";
import { Resources } from "../resources.ts";

export class PseudoTerminal {
  private readonly process: IPtyProcess;
  private readonly listener: IPseudoTerminalListener;
  private readonly isConPty: boolean;
  private readonly asksAfterResize: boolean;
  private readonly heldKeys: string[] = [];
  private hasExited: boolean = false;
  private isEnding: boolean = false;
  private openRequests: number = 0;
  private isResizeAsking: boolean = false;
  private isRequestShared: boolean = false;
  private requestTime: number = Number.NEGATIVE_INFINITY;
  private hasOutput: boolean = false;
  private outputEnd: string = String.empty;
  private answerLimit: NodeJS.Timeout | undefined = undefined;

  public constructor(process: IPtyProcess, listener: IPseudoTerminalListener, isConPty: boolean = false, asksAfterResize: boolean = isConPty) {
    this.process = process;
    this.listener = listener;
    this.isConPty = isConPty;
    this.asksAfterResize = isConPty && asksAfterResize;
    this.process.onData(t => {
      this.hasOutput = true;
      if (this.isConPty)
        this.watchCursorRequests(t);
      this.listener.onData(t);
    });
    this.process.onExit(t => {
      this.hasExited = true;
      this.releaseKeys();
      if (!this.isEnding)
        void this.endAsync().catch((error: unknown) => this.listener.onEndFailed(error));
      this.listener.onExit(PseudoTerminal.toExitCode(t));
    });
  }

  public get pid(): number | null {
    return this.process.pid;
  }

  public get isEndForced(): boolean {
    return this.process.isEndForced;
  }

  public get isHoldingKeys(): boolean {
    return this.openRequests > 0;
  }

  public write(data: string): void {
    if (this.hasExited)
      return;
    if (this.openRequests === 0)
      this.process.write(data);
    else
      this.heldKeys.push(data);
  }

  public answer(data: string): void {
    if (this.hasExited)
      return;
    this.process.write(data);
    if (this.openRequests === 0)
      return;
    this.openRequests = Math.max(0, this.openRequests - (data.match(Resources.cursorAnswers) ?? []).length);
    if (this.openRequests === 0)
      this.releaseKeys();
  }

  public resize(size: TerminalSize): void {
    if (this.hasExited)
      return;
    this.process.resize(size.columns, size.rows);
    if (!this.asksAfterResize || !this.hasOutput || this.isResizeAsking)
      return;
    this.isResizeAsking = true;
    this.isRequestShared = Date.now() - this.requestTime < Resources.cursorRequestFrameMilliseconds;
    this.openRequests++;
    this.limitAnswers();
  }

  public async readForegroundProcessAsync(): Promise<ForegroundProcess | null> {
    return this.hasExited ? null : await this.process.readForegroundProcessAsync();
  }

  public async readCommandPromptFolderAsync(): Promise<string | null> {
    return this.hasExited ? null : await this.process.readCommandPromptFolderAsync();
  }

  public pause(): void {
    if (!this.hasExited && !this.isEnding)
      this.process.pause();
  }

  public resume(): void {
    if (!this.hasExited)
      this.process.resume();
  }

  public endAsync(): Promise<boolean> {
    this.isEnding = true;
    this.resume();
    return this.process.endAsync();
  }

  private watchCursorRequests(data: string): void {
    const text: string = this.outputEnd + data;
    const requests: number = text.split(Resources.cursorRequest).length - 1;
    this.outputEnd = text.slice(1 - Resources.cursorRequest.length);
    if (requests === 0)
      return;
    this.requestTime = Date.now();
    this.limitAnswers();
    this.openRequests += this.isResizeAsking ? requests - 1 : requests;
    this.isResizeAsking = false;
  }

  private limitAnswers(): void {
    clearTimeout(this.answerLimit);
    this.answerLimit = setTimeout(() => this.releaseUnanswered(), Resources.cursorAnswerMilliseconds);
  }

  private releaseUnanswered(): void {
    if (this.isResizeAsking && !this.isRequestShared)
      this.listener.onResizeUnasked?.();
    this.releaseKeys();
  }

  private releaseKeys(): void {
    clearTimeout(this.answerLimit);
    this.answerLimit = undefined;
    this.openRequests = 0;
    this.isResizeAsking = false;
    if (this.heldKeys.length > 0)
      this.listener.onReleasingKeys?.();
    for (const key of this.heldKeys.splice(0))
      this.write(key);
  }

  private static toExitCode(event: IPtyExitEvent): number | null {
    return Object.isUndefined(event.signal) || event.signal === 0 ? event.exitCode ?? null : null;
  }
}
