/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { signal, untracked, type WritableSignal } from "@angular/core";
import { Confirmation, type IWindowPartContext } from "@noldova/desktop.window";
import { TerminalCommandEnded, TerminalCommandStart, TerminalExited, TerminalNames, TerminalReference } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";

export class RunningCommands {
  private readonly context: IWindowPartContext;
  /** A signal, since a tab's menu is worked out again only when one it read changes. */
  private readonly commands: WritableSignal<ReadonlyMap<string, string>> = signal<ReadonlyMap<string, string>>(new Map<string, string>());

  private lasting: () => void = () => undefined;

  public constructor(context: IWindowPartContext) {
    this.context = context;
    this.on(TerminalNames.outputStartedEvent, t => {
      const start: TerminalCommandStart = TerminalCommandStart.fromJson(t);
      this.commands.update(u => new Map([...u, [start.sessionId, start.command ?? ""]]));
      setTimeout(() => {
        if (untracked(this.commands).has(start.sessionId))
          this.lasting();
      }, 1_000);
    });
    this.on(TerminalNames.commandEndedEvent, t => this.forget(TerminalCommandEnded.fromJson(t).sessionId));
    this.on(TerminalNames.promptStartedEvent, t => this.forget(TerminalReference.fromJson(t).sessionId));
    this.on(TerminalNames.exitedEvent, t => this.forget(TerminalExited.fromJson(t).sessionId));
  }

  public onLasting(listener: () => void): void {
    this.lasting = listener;
  }

  public commandOf(sessionId: string): string | null {
    return this.commands().get(sessionId) ?? null;
  }

  public async mayCloseAsync(sessionId: string): Promise<boolean> {
    const command: string | undefined = untracked(this.commands).get(sessionId);
    return Object.isUndefined(command)
      || await this.context.confirmAsync(new Confirmation(Resources.closeRunningTitle, Resources.formatCloseRunning(command), Resources.closeRunningLabel, true));
  }

  public forget(sessionId: string): void {
    if (untracked(this.commands).has(sessionId))
      this.commands.update(t => new Map([...t].filter(([u]) => u !== sessionId)));
  }

  private on(name: string, listener: (payload: unknown) => void): void {
    this.context.onEvent(name, t => {
      try {
        listener(t);
      }
      catch (error) {
        this.context.log(Resources.formatEventUnread(name, error));
      }
    });
  }
}
