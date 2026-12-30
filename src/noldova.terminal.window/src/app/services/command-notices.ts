/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { effect, untracked, type EffectRef, type Injector, type Signal } from "@angular/core";
import { CommandRun, NotificationPost, NotificationSeverity, QualifiedName } from "@noldova/desktop.protocol";
import type { IWindowPartContext, NotificationHandle } from "@noldova/desktop.window";
import { TerminalCommandEnded, TerminalCommandStart, TerminalCommandStarted, TerminalExited, TerminalNames, TerminalReference, TerminalScreen } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { TimedCommand } from "../models/timed-command.ts";
import { TerminalShownTabs } from "./terminal-shown-tabs.ts";
import { TerminalTabs } from "./terminal-tabs.ts";

export class CommandNotices {
  private static readonly unseen: Map<string, () => void> = new Map<string, () => void>();

  private readonly context: IWindowPartContext;
  private readonly commands: Map<string, TimedCommand> = new Map<string, TimedCommand>();

  public constructor(context: IWindowPartContext) {
    this.context = context;
    this.on(TerminalNames.outputStartedEvent, t => {
      const start: TerminalCommandStart = TerminalCommandStart.fromJson(t);
      this.commands.set(start.sessionId, new TimedCommand(start.command ?? "", performance.now()));
    });
    this.on(TerminalNames.commandStartedEvent, t => {
      const started: TerminalCommandStarted = TerminalCommandStarted.fromJson(t);
      const command: TimedCommand | undefined = this.commands.get(started.sessionId);
      if (command?.command === "")
        command.command = started.command;
    });
    this.on(TerminalNames.screenChangedEvent, t => {
      const screen: TerminalScreen = TerminalScreen.fromJson(t);
      const command: TimedCommand | undefined = this.commands.get(screen.sessionId);
      if (Object.isUndefined(command))
        return;
      command.isFullScreen = screen.isAlternate;
      command.countsFrom = performance.now();
    });
    this.on(TerminalNames.commandEndedEvent, t => {
      const end: TerminalCommandEnded = TerminalCommandEnded.fromJson(t);
      const command: TimedCommand | undefined = this.commands.get(end.sessionId);
      this.commands.delete(end.sessionId);
      if (!Object.isUndefined(command))
        this.tell(end.sessionId, command, end.exitCode);
    });
    this.on(TerminalNames.promptStartedEvent, t => this.commands.delete(TerminalReference.fromJson(t).sessionId));
    this.on(TerminalNames.exitedEvent, t => this.commands.delete(TerminalExited.fromJson(t).sessionId));
  }

  public forget(sessionId: string): void {
    this.commands.delete(sessionId);
    CommandNotices.see(sessionId);
  }

  public static followTab(sessionId: Signal<string>, shown: Signal<boolean>, injector: Injector): () => void {
    const seeing: EffectRef = effect(() => {
      const id: string = sessionId();
      if (shown())
        untracked(() => CommandNotices.seeFocused(id));
    }, { injector });
    const onFocus: () => void = () => {
      if (untracked(shown))
        CommandNotices.see(untracked(sessionId));
    };
    window.addEventListener("focus", onFocus);
    return () => {
      seeing.destroy();
      window.removeEventListener("focus", onFocus);
    };
  }

  private static seeFocused(sessionId: string): void {
    if (document.hasFocus())
      CommandNotices.see(sessionId);
  }

  private static see(sessionId: string): void {
    const clear: (() => void) | undefined = CommandNotices.unseen.get(sessionId);
    CommandNotices.unseen.delete(sessionId);
    clear?.();
  }

  private tell(sessionId: string, command: TimedCommand, exitCode: number | null): void {
    const now: number = performance.now();
    const isShown: boolean = untracked(TerminalShownTabs.of(sessionId));
    if (command.isFullScreen || this.context.readSetting(Resources.commandNoticesSetting) === false || now - command.countsFrom < this.readSeconds() * 1_000
      || isShown && document.hasFocus() || !TerminalTabs.isOpen(this.context, sessionId))
      return;
    CommandNotices.see(sessionId);
    const hasFailed: boolean = !Object.isNull(exitCode) && !Resources.stoppedExitCodes.includes(exitCode);
    const post: NotificationPost = new NotificationPost(QualifiedName.parse(Resources.commandEndedNotification), sessionId,
      Resources.formatCommandEnded(command.command, exitCode), Resources.formatCommandTook(now - command.startedAt, hasFailed ? exitCode : null),
      hasFailed ? NotificationSeverity.Error : NotificationSeverity.Info,
      new CommandRun(QualifiedName.parse(Resources.showTabCommand), { [Resources.sessionIdArgument]: sessionId }), [], null);
    const clearNote: () => void = isShown ? () => undefined
      : this.context.markNote(TerminalTabs.kind, hasFailed ? Resources.commandFailedNote : Resources.commandEndedNote, sessionId);
    let isSeen: boolean = false;
    let handle: NotificationHandle | null = null;
    CommandNotices.unseen.set(sessionId, () => {
      isSeen = true;
      clearNote();
      handle?.dismiss();
    });
    this.context.postNotificationAsync(post).then(t => {
      handle = t;
      if (isSeen)
        t.dismiss();
    }, (error: unknown) => this.context.log(Resources.formatNoticeFailed(error)));
  }

  private readSeconds(): number {
    const seconds: unknown = this.context.readSetting(Resources.commandNoticeSecondsSetting);
    return Object.isNumber(seconds) ? seconds : Resources.commandNoticeSeconds;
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
