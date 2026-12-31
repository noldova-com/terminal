/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { OutputEmitterRef } from "@angular/core";
import "@noldova/context.core";
import type { TerminalAttachment, TerminalExit, TerminalInputEdge, TerminalInputStart, TerminalLineRange } from "@noldova/terminal.protocol";
import type { Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import type { ITerminalSink } from "../interfaces/i-terminal-sink.ts";
import type { PaneInput } from "./pane-input.ts";
import type { TerminalPager } from "./terminal-pager.ts";

export class PaneSink implements ITerminalSink {
  private readonly terminal: Terminal;
  private readonly input: PaneInput;
  private readonly pager: () => TerminalPager;
  private readonly titles: OutputEmitterRef<string>;
  private readonly folders: OutputEmitterRef<string>;
  private readonly end: (text: string) => void;
  private readonly run: () => void;
  private readonly hold: () => () => void;

  public constructor(terminal: Terminal, input: PaneInput, pager: () => TerminalPager, titles: OutputEmitterRef<string>, folders: OutputEmitterRef<string>,
    end: (text: string) => void, run: () => void, hold: () => () => void) {
    this.terminal = terminal;
    this.input = input;
    this.pager = pager;
    this.titles = titles;
    this.folders = folders;
    this.end = end;
    this.run = run;
    this.hold = hold;
  }

  public async drawAsync(attachment: TerminalAttachment, isRecovering: boolean, missed: string, takeCommands: (commands: readonly string[]) => void): Promise<void> {
    const release: () => void = this.hold();
    try {
      await this.pager().drawAsync(attachment, isRecovering, missed);
      this.input.follow(attachment);
      takeCommands(attachment.commands);
      this.terminal.write(String.empty, () => {
        this.input.startAt(attachment.input);
        release();
      });
    }
    catch (error) {
      release();
      throw error;
    }
  }

  public expectCommands(): (commands: readonly string[] | null) => void {
    return this.input.expectCommands();
  }

  public write(data: string, written: () => void): void {
    this.pager().write(data, written);
  }

  public addCommand(command: string): void {
    this.input.remember(command);
  }

  public markInput(edge: TerminalInputEdge, start: TerminalInputStart | null): void {
    this.input.mark(edge, start, this.pager().isLive);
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
