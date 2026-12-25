/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalRunOutcome } from "@noldova/terminal.protocol";

import { CommandPromptPhase } from "../enums/command-prompt-phase.ts";
import type { CommandPromptReading } from "../models/command-prompt-reading.ts";
import { Resources } from "../resources.ts";

export class CommandPromptState {
  private phase: CommandPromptPhase = CommandPromptPhase.Fresh;
  private ownTitle: string | null = null;
  private lineTitle: string | null = null;
  private title: string | null = null;
  private hasInput: boolean = false;
  private returned: string | null = null;

  public get isFresh(): boolean {
    return this.phase === CommandPromptPhase.Fresh;
  }

  public get isUnknown(): boolean {
    return this.phase === CommandPromptPhase.Unknown;
  }

  public get returnedFolder(): string | null {
    return this.returned;
  }

  public changeTitle(title: string): void {
    this.title = title;
    if (this.phase === CommandPromptPhase.Entered && this.startsLine(title)) {
      this.lineTitle = title;
      this.phase = CommandPromptPhase.Running;
    }
    else if (Object.isNull(this.ownTitle) && this.lineTitle?.startsWith(title + Resources.commandPromptTitleSeparator))
      this.ownTitle = title;
  }

  public type(data: string, reading: CommandPromptReading | null): void {
    if (!Resources.lineBreaks.test(data)) {
      this.hasInput = true;
      return;
    }
    const isEmpty: boolean = data === Resources.enterKey && !this.hasInput;
    const isOneLine: boolean = data.search(Resources.lineBreaks) === data.length - 1 && data.endsWith(Resources.enterKey);
    this.hasInput = !isOneLine;
    this.returned = null;
    if (!isOneLine || this.phase !== CommandPromptPhase.Known && !this.isAtPrompt(reading)) {
      this.phase = CommandPromptPhase.Unknown;
      return;
    }
    if (isEmpty)
      return;
    this.ownTitle = this.title;
    this.lineTitle = null;
    this.phase = CommandPromptPhase.Entered;
  }

  public observe(reading: CommandPromptReading): void {
    if (this.phase !== CommandPromptPhase.Running || reading.line.title !== this.ownTitle)
      return;
    if (reading.isAtPrompt)
      this.returned = reading.folder;
    if (reading.isAtEmptyPrompt)
      this.phase = CommandPromptPhase.Known;
  }

  public findRefusal(reading: CommandPromptReading, isCleanStart: boolean): TerminalRunOutcome | null {
    if (this.hasInput)
      return TerminalRunOutcome.Input;
    const isWaiting: boolean = this.isFresh
      ? isCleanStart
      : (this.phase === CommandPromptPhase.Known || this.phase === CommandPromptPhase.Running) && reading.line.title === this.ownTitle;
    if (!isWaiting || Object.isNull(reading.folder))
      return TerminalRunOutcome.Busy;
    if (this.phase === CommandPromptPhase.Running)
      return reading.isAtPrompt || reading.line.beforeCursor === String.empty ? TerminalRunOutcome.Busy : TerminalRunOutcome.NoShell;
    return reading.isAtEmptyPrompt ? null : TerminalRunOutcome.Busy;
  }

  public confirm(): void {
    this.phase = CommandPromptPhase.Known;
  }

  private isAtPrompt(reading: CommandPromptReading | null): boolean {
    return !Object.isNull(reading) && reading.isAtPrompt && !this.isLineTitle(reading.line.title);
  }

  private startsLine(title: string): boolean {
    return Object.isNull(this.ownTitle) ? title.includes(Resources.commandPromptTitleSeparator) : this.isLineTitle(title);
  }

  private isLineTitle(title: string): boolean {
    return Object.isNull(this.ownTitle) ? title === this.lineTitle : title.startsWith(this.ownTitle + Resources.commandPromptTitleSeparator);
  }
}
