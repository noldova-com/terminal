/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { OutputEmitterRef } from "@angular/core";
import "@noldova/context.core";
import { TerminalCommandStep, TerminalInputEdge, type TerminalAttachment, type TerminalCommandRecorded, type TerminalExit, type TerminalInputStart, type TerminalLineRange } from "@noldova/terminal.protocol";
import type { Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import type { ITerminalSink } from "../interfaces/i-terminal-sink.ts";
import type { CommandBadges } from "./command-badges.ts";
import type { PaneInput } from "./pane-input.ts";
import type { TerminalPager } from "./terminal-pager.ts";

export class PaneSink implements ITerminalSink {
  private readonly terminal: Terminal;
  private readonly input: PaneInput;
  private readonly badges: CommandBadges;
  private readonly pager: () => TerminalPager;
  private readonly titles: OutputEmitterRef<string>;
  private readonly folders: OutputEmitterRef<string>;
  private readonly end: (text: string) => void;
  private readonly run: () => void;
  private readonly hold: () => () => void;

  public constructor(terminal: Terminal, input: PaneInput, badges: CommandBadges, pager: () => TerminalPager, titles: OutputEmitterRef<string>, folders: OutputEmitterRef<string>,
    end: (text: string) => void, run: () => void, hold: () => () => void) {
    this.terminal = terminal;
    this.input = input;
    this.badges = badges;
    this.pager = pager;
    this.titles = titles;
    this.folders = folders;
    this.end = end;
    this.run = run;
    this.hold = hold;
  }

  public async drawAsync(attachment: TerminalAttachment, isRecovering: boolean): Promise<void> {
    const release: () => void = this.hold();
    this.badges.clear();
    try {
      await this.pager().drawAsync(attachment, isRecovering);
    }
    catch (error) {
      release();
      throw error;
    }
    this.input.follow(attachment);
    this.terminal.write(String.empty, () => {
      try {
        this.input.startAt(attachment.input);
        for (const row of attachment.commandRows) {
          this.badges.mark(row.recorded.offset, row.rowsAbove);
          this.badges.show(row.recorded);
        }
      }
      finally {
        release();
      }
    });
  }

  public write(data: string, written: () => void): void {
    this.pager().write(data, written);
  }

  public addCommand(command: string): void {
    this.input.remember(command);
  }

  public markInput(edge: TerminalInputEdge, start: TerminalInputStart | null, offset: number): void {
    this.input.mark(edge, start, this.pager().isLive);
    if (edge === TerminalInputEdge.End)
      this.badges.mark(offset);
    else if (edge === TerminalInputEdge.Start && Object.isNull(start) && this.pager().isLive)
      this.pager().places.startInput();
  }

  public markCommand(step: TerminalCommandStep, exitCode: number | null, offset: number): void {
    if (step === TerminalCommandStep.End)
      this.pager().places.end(exitCode);
    else if (this.pager().isLive)
      this.pager().places.start(offset);
  }

  public showRecorded(recorded: TerminalCommandRecorded): void {
    this.terminal.write(String.empty, () => this.badges.show(recorded));
  }

  public follow(stored: TerminalLineRange): void {
    this.pager().follow(stored);
  }

  public showTitle(title: string): void {
    this.titles.emit(title.slice(0, Resources.maximumTitleLength));
  }

  public showCwd(cwd: string): void {
    this.folders.emit(cwd);
  }

  public showExit(exit: TerminalExit): void {
    this.end(Resources.formatExit(exit.exitCode));
  }

  public showRunning(): void {
    this.run();
  }

  public showLost(): void {
    this.end(Resources.closed);
  }
}
