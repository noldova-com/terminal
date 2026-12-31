/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { JsonException } from "@noldova/context.json";
import type { IWindowPartContext } from "@noldova/desktop.window";
import { ArgumentValidator, type ArgumentProblem, Resources as ProtocolResources, TerminalCommandEnded, TerminalExited, TerminalNames, TerminalReference, TerminalShellKind, type TerminalFolderChanged, type TerminalLaunched, type TerminalSummary } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { LaunchArgumentRefusedException } from "../exceptions/launch-argument-refused.exception.ts";
import { LaunchFolderMissingException } from "../exceptions/launch-folder-missing.exception.ts";
import { LaunchPartInactiveException } from "../exceptions/launch-part-inactive.exception.ts";
import { LaunchRowsRefusedException } from "../exceptions/launch-rows-refused.exception.ts";
import { LaunchRowsWithoutTabException } from "../exceptions/launch-rows-without-tab.exception.ts";
import { LaunchTitleRefusedException } from "../exceptions/launch-title-refused.exception.ts";
import { TerminalEndedException } from "../exceptions/terminal-ended.exception.ts";
import { LaunchedTab } from "../models/launched-tab.ts";
import { LaunchedTerminal } from "../models/launched-terminal.ts";
import { TerminalEnd } from "../models/terminal-end.ts";
import type { TerminalLaunch } from "../models/terminal-launch.ts";
import { TerminalDockGrowths } from "./terminal-dock-growths.ts";
import { TerminalLaunchEnds } from "./terminal-launch-ends.ts";
import { TerminalPart } from "./terminal-part.ts";
import { TerminalFocus } from "./terminal-focus.ts";
import { TerminalRuntimeClient } from "./terminal-runtime-client.ts";
import { TerminalShownTabs } from "./terminal-shown-tabs.ts";
import { TerminalTabs } from "./terminal-tabs.ts";

export class TerminalLauncher {
  public static async openAsync(context: IWindowPartContext, request: TerminalLaunch): Promise<LaunchedTerminal> {
    const part: IWindowPartContext = TerminalLauncher.check(request);
    const client: TerminalRuntimeClient = new TerminalRuntimeClient(context);
    const early: Map<string, TerminalEnd> = new Map<string, TerminalEnd>();
    let onEnd: (sessionId: string, end: TerminalEnd) => void = (sessionId, end) => {
      early.set(sessionId, end);
    };
    const stopListening: () => void = TerminalLauncher.onExited(context, (sessionId, end) => onEnd(sessionId, end));
    const earlyCommands: Map<string, number | null> = new Map<string, number | null>();
    let onCommandEnd: (sessionId: string, exitCode: number | null) => void = (sessionId, exitCode) => {
      earlyCommands.set(sessionId, exitCode);
    };
    const stopCommands: () => void = Object.isNull(request.command) ? () => undefined : context.onEvent(TerminalNames.launchCommandEndedEvent, t => {
      let ended: TerminalCommandEnded;
      try {
        ended = TerminalCommandEnded.fromJson(t);
      }
      catch (error) {
        if (!(error instanceof JsonException))
          throw error;
        context.log(Resources.formatEventUnread(TerminalNames.launchCommandEndedEvent, error));
        return;
      }
      onCommandEnd(ended.sessionId, ended.exitCode);
    });
    const prompted: Set<string> = new Set<string>();
    let onPrompt: (sessionId: string) => void = sessionId => {
      prompted.add(sessionId);
    };
    const stopPrompts: () => void = TerminalLauncher.onPromptStarted(context, sessionId => onPrompt(sessionId));
    let launched: TerminalLaunched;
    try {
      launched = await client.launchAsync(request.folder, request.environment, request.notice, request.command, request.opensTab, request.shellKinds,
        request.keepsAlive);
    }
    catch (error) {
      stopListening();
      stopCommands();
      stopPrompts();
      throw error;
    }
    const sessionId: string | null = launched.sessionId;
    if (Object.isNull(sessionId)) {
      stopListening();
      stopCommands();
      stopPrompts();
      throw new LaunchFolderMissingException(String(launched.missingFolder));
    }
    const ended: Promise<TerminalEnd> = new Promise<TerminalEnd>(resolve => {
      const finish: (end: TerminalEnd) => void = end => {
        stopListening();
        TerminalLaunchEnds.remove(finish);
        resolve(end);
      };
      TerminalLaunchEnds.add(finish);
      onEnd = (id, end) => {
        if (id === sessionId)
          finish(end);
      };
      const end: TerminalEnd | undefined = early.get(sessionId);
      if (!Object.isUndefined(end))
        finish(end);
    });
    const commandEnded: Promise<number | null> = new Promise<number | null>(resolve => {
      const finish: (exitCode: number | null) => void = exitCode => {
        stopCommands();
        resolve(exitCode);
      };
      onCommandEnd = (id, exitCode) => {
        if (id === sessionId)
          finish(exitCode);
      };
      void ended.then(() => finish(null));
      const exitCode: number | null | undefined = Object.isNull(request.command) ? null : earlyCommands.get(sessionId);
      if (!Object.isUndefined(exitCode))
        finish(exitCode);
    });
    const firstPrompt: Promise<void> = TerminalLauncher.firstPromptOf(sessionId, launched.marksPrompts, prompted.has(sessionId), ended, stopPrompts,
      handle => {
        onPrompt = id => {
          if (id === sessionId)
            handle();
        };
      });
    if (!Object.isNull(request.minimumRows))
      void ended.then(TerminalDockGrowths.ask(sessionId, request.minimumRows));
    if (request.opensTab)
      await new TerminalRuntimeClient(part).openTabsAsync([sessionId], null, () => TerminalPart.context === part, request.focuses, request.title,
        request.revealsDock);
    return new LaunchedTerminal(sessionId, ended, () => TerminalLauncher.closeAsync(client, sessionId, request.opensTab), commandEnded,
      (text, isEnter) => TerminalLauncher.writeAsync(client, sessionId, text, isEnter), launched.shellKind ?? TerminalShellKind.Other,
      folder => TerminalLauncher.changeFolderAsync(client, sessionId, folder), TerminalLauncher.tabOf(sessionId, request.opensTab, ended), firstPrompt,
      launched.marksPrompts);
  }

  public static async attachAsync(context: IWindowPartContext, sessionId: string): Promise<LaunchedTerminal> {
    if (Object.isNull(TerminalPart.context))
      throw new LaunchPartInactiveException();
    const client: TerminalRuntimeClient = new TerminalRuntimeClient(context);
    const early: TerminalEnd[] = [];
    let onEnd: (end: TerminalEnd) => void = end => {
      early.push(end);
    };
    const stopListening: () => void = TerminalLauncher.onExited(context, (id, end) => {
      if (id === sessionId)
        onEnd(end);
    });
    let isPrompted: boolean = false;
    let onPrompt: () => void = () => {
      isPrompted = true;
    };
    const stopPrompts: () => void = TerminalLauncher.onPromptStarted(context, id => {
      if (id === sessionId)
        onPrompt();
    });
    let terminal: TerminalSummary | undefined;
    try {
      terminal = (await client.listAsync()).find(t => t.sessionId === sessionId);
    }
    catch (error) {
      stopListening();
      stopPrompts();
      throw error;
    }
    if (Object.isUndefined(terminal)) {
      stopListening();
      stopPrompts();
      throw new TerminalEndedException(sessionId);
    }
    const hasTab: boolean = terminal.opensTab;
    const ended: Promise<TerminalEnd> = new Promise<TerminalEnd>(resolve => {
      const finish: (end: TerminalEnd) => void = end => {
        stopListening();
        TerminalLaunchEnds.remove(finish);
        resolve(end);
      };
      TerminalLaunchEnds.add(finish);
      onEnd = finish;
      const end: TerminalEnd | undefined = early.at(0);
      if (!Object.isUndefined(end))
        finish(end);
    });
    const firstPrompt: Promise<void> = TerminalLauncher.firstPromptOf(sessionId, terminal.marksPrompts, isPrompted || terminal.hasPrompted, ended, stopPrompts,
      handle => {
        onPrompt = handle;
      });
    return new LaunchedTerminal(sessionId, ended, () => TerminalLauncher.closeAsync(client, sessionId, hasTab), ended.then(() => null),
      (text, isEnter) => TerminalLauncher.writeAsync(client, sessionId, text, isEnter), terminal.shellKind,
      folder => TerminalLauncher.changeFolderAsync(client, sessionId, folder), TerminalLauncher.tabOf(sessionId, hasTab, ended), firstPrompt,
      terminal.marksPrompts);
  }

  private static firstPromptOf(sessionId: string, marksPrompts: boolean, isPrompted: boolean, ended: Promise<TerminalEnd>, stopPrompts: () => void,
    listen: (handle: () => void) => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let isSettled: boolean = false;
      const settle: (hasPrompted: boolean) => void = hasPrompted => {
        if (isSettled)
          return;
        isSettled = true;
        stopPrompts();
        if (hasPrompted)
          resolve();
        else
          reject(new TerminalEndedException(sessionId));
      };
      void ended.then(() => settle(false));
      if (!marksPrompts) {
        stopPrompts();
        return;
      }
      if (isPrompted) {
        settle(true);
        return;
      }
      listen(() => settle(true));
    });
  }

  private static tabOf(sessionId: string, hasTab: boolean, ended: Promise<TerminalEnd>): LaunchedTab {
    if (!hasTab)
      return LaunchedTab.none;
    void ended.then(() => TerminalShownTabs.forget(sessionId));
    return new LaunchedTab((isFocused, revealDock) => TerminalLauncher.showTabAsync(sessionId, isFocused, revealDock),
      () => TerminalLauncher.withPart(t => TerminalTabs.hideDock(t, sessionId)), TerminalShownTabs.of(sessionId));
  }

  private static withPart(use: (part: IWindowPartContext) => void): void {
    if (!Object.isNull(TerminalPart.context))
      use(TerminalPart.context);
  }

  private static async showTabAsync(sessionId: string, isFocused: boolean, revealDock: boolean): Promise<void> {
    const part: IWindowPartContext | null = TerminalPart.context;
    if (Object.isNull(part))
      throw new LaunchPartInactiveException();
    if (isFocused)
      TerminalFocus.takeUnasked(sessionId);
    else if (Object.isUndefined(TerminalFocus.find(sessionId)))
      TerminalFocus.openUnasked(sessionId);
    await new TerminalRuntimeClient(part).openTabsAsync([sessionId], null, () => TerminalPart.context === part, true, null, revealDock);
    if (isFocused)
      TerminalFocus.find(sessionId)?.focusWhenShown();
  }

  private static onPromptStarted(context: IWindowPartContext, handle: (sessionId: string) => void): () => void {
    return context.onEvent(TerminalNames.promptStartedEvent, t => {
      let reference: TerminalReference;
      try {
        reference = TerminalReference.fromJson(t);
      }
      catch (error) {
        if (!(error instanceof JsonException))
          throw error;
        context.log(Resources.formatEventUnread(TerminalNames.promptStartedEvent, error));
        return;
      }
      handle(reference.sessionId);
    });
  }

  private static onExited(context: IWindowPartContext, handle: (sessionId: string, end: TerminalEnd) => void): () => void {
    return context.onEvent(TerminalNames.exitedEvent, t => {
      let exited: TerminalExited;
      try {
        exited = TerminalExited.fromJson(t);
      }
      catch (error) {
        if (!(error instanceof JsonException))
          throw error;
        context.log(Resources.formatEventUnread(TerminalNames.exitedEvent, error));
        return;
      }
      handle(exited.sessionId, new TerminalEnd(exited.exit.endedBy, exited.exit.exitCode));
    });
  }

  private static async writeAsync(client: TerminalRuntimeClient, sessionId: string, text: string, isEnter: boolean): Promise<void> {
    try {
      await client.writeAsync(sessionId, text, isEnter);
    }
    catch (error) {
      if (TerminalRuntimeClient.isNotFound(error))
        throw new TerminalEndedException(sessionId);
      throw error;
    }
  }

  private static async changeFolderAsync(client: TerminalRuntimeClient, sessionId: string, folder: string): Promise<TerminalFolderChanged> {
    try {
      return await client.changeFolderAsync(sessionId, folder);
    }
    catch (error) {
      if (TerminalRuntimeClient.isNotFound(error))
        throw new TerminalEndedException(sessionId);
      throw error;
    }
  }

  private static async closeAsync(client: TerminalRuntimeClient, sessionId: string, hasTab: boolean): Promise<void> {
    if (hasTab)
      TerminalLauncher.withPart(t => TerminalTabs.close(t, sessionId, false));
    try {
      await client.closeAsync(sessionId);
    }
    catch (error) {
      if ((await client.listAsync()).some(t => t.sessionId === sessionId))
        throw error;
    }
  }

  private static check(request: TerminalLaunch): IWindowPartContext {
    const part: IWindowPartContext | null = TerminalPart.context;
    if (Object.isNull(part))
      throw new LaunchPartInactiveException();
    if (!Object.isNull(request.title) && (String.isNullOrWhitespace(request.title) || request.title.length > Resources.maximumTitleLength))
      throw new LaunchTitleRefusedException(Resources.maximumTitleLength);
    const rows: number | null = request.minimumRows;
    if (!Object.isNull(rows) && !(Number.isInteger(rows) && rows >= 1 && rows <= Resources.maximumMinimumRows))
      throw new LaunchRowsRefusedException(Resources.maximumMinimumRows);
    if (!Object.isNull(rows) && !request.opensTab)
      throw new LaunchRowsWithoutTabException();
    const problem: ArgumentProblem | null =
      (Object.isNull(request.folder) ? null : ArgumentValidator.findAbsolutePathProblem(Resources.folderArgument, request.folder)) ??
      ArgumentValidator.findEnvironmentProblem(Resources.environmentArgument, request.environment) ??
      (Object.isNull(request.notice) ? null : ArgumentValidator.findNonBlankProblem(Resources.noticeArgument, request.notice, ProtocolResources.maximumNoticeLength)) ??
      (Object.isNull(request.command) ? null : ArgumentValidator.findCommandProblem(Resources.commandArgument, request.command)) ??
      ArgumentValidator.findEachOneOfProblem(Resources.shellKindsArgument, request.shellKinds, Object.values(TerminalShellKind));
    if (!Object.isNull(problem))
      throw new LaunchArgumentRefusedException(problem.parameterName, problem.reason);
    return part;
  }
}
