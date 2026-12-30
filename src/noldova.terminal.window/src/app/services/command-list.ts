/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { signal, untracked, type Signal, type WritableSignal } from "@angular/core";
import type { IWindowPartContext } from "@noldova/desktop.window";
import { TerminalNames } from "@noldova/terminal.protocol";
import type { ClipboardWriter } from "@noldova/ui.components.angular";

import { Resources } from "../../resources.ts";
import type { IPaneActions } from "../interfaces/i-pane-actions.ts";
import { CommandOutput } from "./command-output.ts";
import { PaneActions } from "./pane-actions.ts";
import { TerminalTabs } from "./terminal-tabs.ts";

export type ListedCommand = {
  readonly sessionId: string;
  readonly terminal: string;
  readonly commandId: number;
  readonly line: number;
  readonly text: string | null;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly isRunning: boolean;
  readonly exitCode: number | null;
};

/** The commands of the terminals that have a tab in this window: the running ones, then the newest. The runtime keeps them, as long as their text. */
export class CommandList {
  /** Long enough that a command that ends at once never shows as a running one. */
  private static readonly settleMilliseconds: number = 200;
  private static readonly openTries: number = 60;
  private static readonly openWaitMilliseconds: number = 50;
  private static shared: CommandList | null = null;
  private readonly context: IWindowPartContext;
  private readonly known: WritableSignal<readonly ListedCommand[]> = signal<readonly ListedCommand[]>([]);
  /** The last command each terminal had when its pane was cleared, since the runtime keeps the text a pane clears. */
  private readonly cleared: Map<string, number> = new Map<string, number>();
  private followers: number = 0;
  private settling: ReturnType<typeof setTimeout> | undefined = undefined;
  private going: number = 0;
  public readonly commands: Signal<readonly ListedCommand[]> = this.known.asReadonly();

  private constructor(context: IWindowPartContext) {
    this.context = context;
    for (const name of [TerminalNames.outputStartedEvent, TerminalNames.commandStartedEvent, TerminalNames.commandEndedEvent, TerminalNames.promptStartedEvent,
      TerminalNames.exitedEvent, TerminalNames.closedEvent, TerminalNames.renamedEvent, TerminalNames.movedEvent])
      context.onEvent(name, () => this.loadSoon());
  }

  public static get current(): CommandList | null {
    return CommandList.shared;
  }

  public static serve(context: IWindowPartContext): void {
    CommandList.shared = new CommandList(context);
  }

  /** Keeps the list up to date until the returned function is called. */
  public follow(): () => void {
    this.followers++;
    void this.loadAsync();
    return () => this.followers--;
  }

  public clear(sessionId: string): void {
    void this.readAsync().then(t => {
      this.cleared.set(sessionId, Math.max(-1, ...t.filter(u => u.sessionId === sessionId && !u.isRunning).map(u => u.commandId)));
      this.show(t);
    }).catch((error: unknown) => this.log(error));
  }

  public async goToAsync(command: ListedCommand): Promise<void> {
    if (!TerminalTabs.isOpen(this.context, command.sessionId))
      return;
    const going: number = ++this.going;
    await this.context.runCommandAsync(Resources.showTabCommand, { [Resources.sessionIdArgument]: command.sessionId });
    const { line } = (await this.readAsync()).find(t => CommandList.isSame(t, command)) ?? command;
    // A tab that wasn't shown yet draws its lines first.
    for (let tries: number = 0; tries < CommandList.openTries && going === this.going; tries++) {
      const pane: IPaneActions | null = PaneActions.of(command.sessionId);
      if (await pane?.goToAsync(command.commandId, line) === true)
        return;
      await new Promise<void>(resolve => setTimeout(resolve, CommandList.openWaitMilliseconds));
    }
  }

  public async copyOutputAsync(command: ListedCommand, clipboard: ClipboardWriter): Promise<string> {
    try {
      return await CommandOutput.copyAsync(this.context, clipboard, command.sessionId, command.commandId);
    }
    catch (error) {
      this.context.log(Resources.formatCopyFailed(error));
      return Resources.copyFailed;
    }
  }

  public static isSame(one: ListedCommand, other: ListedCommand): boolean {
    return one.sessionId === other.sessionId && one.commandId === other.commandId;
  }

  private loadSoon(): void {
    if (this.followers === 0 || !Object.isUndefined(this.settling))
      return;
    this.settling = setTimeout(() => {
      this.settling = undefined;
      void this.loadAsync();
    }, CommandList.settleMilliseconds);
  }

  private async loadAsync(): Promise<void> {
    try {
      this.show(await this.readAsync());
    }
    catch (error) {
      this.log(error);
    }
  }

  private async readAsync(): Promise<readonly ListedCommand[]> {
    return (await this.context.requestAsync("terminal.commandList", null) as unknown as { readonly commands: readonly ListedCommand[] }).commands;
  }

  private show(commands: readonly ListedCommand[]): void {
    this.known.set(untracked(() => commands.filter(t => (t.isRunning || t.commandId > (this.cleared.get(t.sessionId) ?? -1)) && TerminalTabs.isOpen(this.context, t.sessionId))));
  }

  private log(error: unknown): void {
    this.context.log(`The commands couldn't be listed: ${error}`);
  }
}
