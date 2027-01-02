/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { Type } from "@angular/core";
import { ArgumentException } from "@noldova/context.exceptions";
import type { JsonValue } from "@noldova/context.json";
import { CommandContribution, ContentPadding, DockSide, DocumentContribution, ViewContribution, type IWindowPart, type IWindowPartContext } from "@noldova/desktop.window";
import { TerminalName, TerminalNames, TerminalReference, TerminalRunEnded, TerminalSummary } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { TerminalFeature } from "../enums/terminal-feature.ts";
import type { IPaneActions } from "../interfaces/i-pane-actions.ts";
import { TerminalNewArguments } from "../models/terminal-new-arguments.ts";
import { TerminalTabKey } from "../models/terminal-tab-key.ts";
import type { TerminalTabRecord } from "../models/terminal-tab-record.ts";
import { PaneActions } from "./pane-actions.ts";
import { TerminalConnection } from "./terminal-connection.ts";
import { TerminalFocus } from "./terminal-focus.ts";
import { TerminalLaunchEnds } from "./terminal-launch-ends.ts";
import { TerminalListeners } from "./terminal-listeners.ts";
import { TerminalNew } from "./terminal-new.ts";
import { TerminalOwners } from "./terminal-owners.ts";
import { TerminalPart } from "./terminal-part.ts";
import { TerminalRestartTargets } from "./terminal-restart-targets.ts";
import { TerminalRunEnds } from "./terminal-run-ends.ts";
import { TerminalRunNotices } from "./terminal-run-notices.ts";
import { TerminalRuntimeClient } from "./terminal-runtime-client.ts";
import { TerminalShellMenu } from "./terminal-shell-menu.ts";
import { TerminalStart } from "./terminal-start.ts";
import { TerminalTabs } from "./terminal-tabs.ts";
import { TerminalToggle } from "./terminal-toggle.ts";

export class TerminalWindowPart implements IWindowPart {
  private rejoinAsync: (() => Promise<void>) | null = null;
  private stopServing: () => void = () => undefined;
  private activation: number = 0;

  public readonly moduleId: string = Resources.moduleId;
  public readonly padding: ContentPadding = ContentPadding.None;

  public async activateAsync(context: IWindowPartContext): Promise<void> {
    const client: TerminalRuntimeClient = new TerminalRuntimeClient(context);
    const activation: number = ++this.activation;
    const tabs: TerminalTabRecord = TerminalTabs.start(context, TerminalStart.opensAsDocuments);
    const serving: Promise<void> = TerminalWindowPart.startWindowAsync(context, client).then(() => {
      if (this.activation === activation)
        this.stopServing = TerminalPart.serve(context);
    });
    const shells: TerminalShellMenu = new TerminalShellMenu(context);
    let reopening: Promise<void> = Promise.resolve();
    this.rejoinAsync = async () => {
      await TerminalWindowPart.showOwnerAsync(context, client);
      await TerminalWindowPart.restoreAsync(context, client, tabs.areDocuments);
      await client.nameTabsAsync();
    };
    context.registerView(new ViewContribution(Resources.panelView, Resources.panelTitle, Resources.panelIcon, DockSide.Bottom, false,
      () => TerminalWindowPart.loadPanelAsync(), ContentPadding.None));
    TerminalWindowPart.registerTabs(context, client, tabs);
    context.registerCommand(new CommandContribution(Resources.newCommand, Resources.newTitle, Resources.newIcon, TerminalWindowPart.readNewKey(tabs), async commandArguments => {
      const parsed: TerminalNewArguments = TerminalNewArguments.fromJson(commandArguments);
      if (!parsed.isPlain || !await TerminalNew.runAsync())
        await TerminalWindowPart.openNewAsync(context, client, shells, tabs, parsed);
      return null;
    }));
    context.registerCommand(new CommandContribution(Resources.newWithShellCommand, Resources.newWithShellTitle, Resources.newIcon, null, async commandArguments => {
      const parsed: TerminalNewArguments = TerminalNewArguments.fromJson(commandArguments);
      if (Object.isNull(parsed.shellId))
        throw new ArgumentException(Resources.shellIdRequired, Resources.shellIdArgument);
      await TerminalWindowPart.openNewAsync(context, client, shells, tabs, parsed);
      return null;
    }, t => !Object.isNull(TerminalNewArguments.fromJson(t).shellId)));
    context.registerCommand(new CommandContribution(Resources.toggleCommand, Resources.toggleTitle, Resources.toggleIcon, Resources.toggleKey, async () => {
      if (await TerminalToggle.runAsync())
        return null;
      if (!await TerminalFocus.toggleAsync())
        await TerminalWindowPart.openNewAsync(context, client, shells, tabs, TerminalNewArguments.forNewOwner());
      return null;
    }));
    context.registerCommand(new CommandContribution(Resources.restartCommand, Resources.restartTitle, Resources.restartIcon, null, async commandArguments => {
      await TerminalRestartTargets.find(TerminalTabKey.fromArguments(commandArguments))?.restartAsync();
      return null;
    }, undefined, null, t => TerminalRestartTargets.find(TerminalTabKey.fromArguments(t))?.canRestart() ?? false));
    if (TerminalStart.has(TerminalFeature.Find))
      TerminalWindowPart.registerFind(context, tabs);
    context.provideMenuGroup(Resources.shellListGroup, () => shells.listRows());
    context.provideSettingOptions(Resources.defaultShellSetting, () => shells.listOptions());
    void shells.loadAsync();
    context.onEvent(TerminalNames.closedEvent, t => {
      try {
        TerminalTabs.close(context, TerminalReference.fromJson(t).sessionId, false);
      }
      catch (error) {
        context.log(Resources.formatClosedFailed(error));
      }
    });
    context.onEvent(TerminalNames.openedEvent,
      t => void TerminalWindowPart.openOwnedAsync(client, t).catch((error: unknown) => context.log(Resources.formatOwnedOpenFailed(error))));
    context.onEvent(TerminalNames.runOpenedEvent, t => TerminalRunNotices.notice(TerminalReference.fromJson(t).sessionId));
    context.onEvent(TerminalNames.runEndedEvent, t => TerminalRunEnds.end(TerminalRunEnded.fromJson(t)));
    context.onEvent(TerminalNames.movedEvent,
      t => void TerminalWindowPart.openMovedAsync(context, client, tabs, reopening, t).catch((error: unknown) => context.log(Resources.formatMovedOpenFailed(error))));
    context.onEvent(TerminalNames.renamedEvent,
      t => void client.retitleAsync(TerminalName.fromJson(t)).catch((error: unknown) => context.log(Resources.formatRetitleFailed(error))));
    reopening = TerminalWindowPart.reopenAsync(context, client, shells, tabs);
    await Promise.all([serving, reopening]);
  }

  public async reconnectAsync(): Promise<boolean> {
    TerminalLaunchEnds.detachAll();
    TerminalListeners.detachAll();
    TerminalRunEnds.detachAll();
    await this.rejoinAsync?.();
    TerminalConnection.reattachAll();
    return true;
  }

  public async deactivateAsync(): Promise<void> {
    this.activation++;
    this.stopServing();
    TerminalLaunchEnds.detachAll();
    TerminalListeners.detachAll();
    TerminalRunEnds.detachAll();
  }

  private static readNewKey(tabs: TerminalTabRecord): string {
    return TerminalWindowPart.readAppKey(tabs, Resources.newTabKey, Resources.newTabElsewhereKey) ?? Resources.newKey;
  }

  /** A key only an app whose window is its terminals gives. Outside macOS a plain Ctrl key belongs to the shell, so the key has Shift too. */
  private static readAppKey(tabs: TerminalTabRecord, onMac: string, elsewhere: string | null): string | null {
    if (!tabs.areDocuments)
      return null;
    return navigator.platform.startsWith(Resources.macPlatformPrefix) ? onMac : elsewhere;
  }

  private static registerFind(context: IWindowPartContext, tabs: TerminalTabRecord): void {
    const register: (name: string, title: string, icon: string | null, key: string | null, run: (pane: IPaneActions | null) => void) => void =
      (name, title, icon, key, run) => context.registerCommand(new CommandContribution(name, title, icon, key, async () => {
        run(PaneActions.last);
        return null;
      }, () => !Object.isNull(PaneActions.last)));
    register(Resources.findCommand, Resources.findTitle, Resources.findIcon,
      TerminalWindowPart.readAppKey(tabs, Resources.findKey, Resources.findElsewhereKey), t => t?.find());
    register(Resources.findNextCommand, Resources.findNextTitle, null, TerminalWindowPart.readAppKey(tabs, Resources.findNextKey, null), t => t?.findNext(false));
    register(Resources.findPreviousCommand, Resources.findPreviousTitle, null, TerminalWindowPart.readAppKey(tabs, Resources.findPreviousKey, null), t => t?.findNext(true));
    register(Resources.clearCommand, Resources.clearTitle, Resources.clearIcon,
      TerminalWindowPart.readAppKey(tabs, Resources.clearKey, Resources.clearElsewhereKey), t => t?.clear());
  }

  private static registerTabs(context: IWindowPartContext, client: TerminalRuntimeClient, tabs: TerminalTabRecord): void {
    const closeTerminal: (sessionId: string) => void =
      t => void client.closeAsync(t).catch((error: unknown) => context.log(Resources.formatCloseFailed(error)));
    const renameTerminal: (sessionId: string, title: string) => void =
      (sessionId, title) => void client.renameAsync(sessionId, title).catch((error: unknown) => context.log(Resources.formatRenameFailed(error)));
    if (tabs.areDocuments) {
      context.registerDocument(new DocumentContribution(Resources.sessionDocument, () => TerminalWindowPart.loadSessionAsync(), ContentPadding.None,
        { tabRowPlace: Resources.tabRowPlace, isRenamable: true }));
      context.onDocumentClosed(Resources.sessionDocument, t => {
        tabs.remove(t);
        closeTerminal(t);
      });
      context.onTabRenamed(Resources.sessionDocument, renameTerminal);
      return;
    }
    context.registerView(new ViewContribution(TerminalNames.sessionView, Resources.panelTitle, Resources.panelIcon, DockSide.Bottom, false,
      () => TerminalWindowPart.loadSessionAsync(), ContentPadding.None, { hasInstances: true, tabRowPlace: Resources.tabRowPlace, isRenamable: true }));
    context.onViewClosed(TerminalNames.sessionView, closeTerminal);
    context.onTabRenamed(TerminalNames.sessionView, renameTerminal);
  }

  private static openNewAsync(context: IWindowPartContext, client: TerminalRuntimeClient, shells: TerminalShellMenu, tabs: TerminalTabRecord,
    options: TerminalNewArguments): Promise<void> {
    return tabs.trackAsync(TerminalWindowPart.openNowAsync(context, client, shells, options));
  }

  private static async openNowAsync(context: IWindowPartContext, client: TerminalRuntimeClient, shells: TerminalShellMenu,
    options: TerminalNewArguments): Promise<void> {
    const owner: string | null = options.takesNewOwner ? TerminalOwners.readNewOwner() : options.owner;
    let sessionId: string;
    try {
      sessionId = await client.openAsync(options.shellId, options.folder, false, owner, Object.isNull(owner) || owner === TerminalOwners.shown);
    }
    catch (error) {
      if (!Object.isNull(options.shellId)) {
        context.log(Resources.formatShellOpenFailed(options.shellId, error));
        void shells.loadAsync();
      }
      throw error;
    }
    if (!Object.isNull(owner) && owner !== TerminalOwners.shown) {
      if (options.takesNewOwner)
        context.log(Resources.formatNewOwnerHidden(owner));
      return;
    }
    await client.openTabsAsync([sessionId], options.tabGroup, () => Object.isNull(owner) || owner === TerminalOwners.shown, true, null, true,
      options.after);
  }

  private static async openOwnedAsync(client: TerminalRuntimeClient, payload: JsonValue): Promise<void> {
    const summary: TerminalSummary = TerminalSummary.fromJson(payload);
    const owner: string | null = summary.owner;
    if (!Object.isNull(owner) && owner === TerminalOwners.shown && summary.opensTab)
      await client.openTabsAsync([summary.sessionId], null, () => owner === TerminalOwners.shown, false);
  }

  /** Opens the tab of a terminal whose own window was closed while a program ran in it, when this window is the one it goes on in. */
  private static async openMovedAsync(context: IWindowPartContext, client: TerminalRuntimeClient, tabs: TerminalTabRecord, reopening: Promise<void>,
    payload: JsonValue): Promise<void> {
    const moved: TerminalSummary = TerminalSummary.fromJson(payload);
    if (moved.windowKey === context.windowKey)
      await tabs.trackAsync(TerminalWindowPart.openMovedOnceAsync(context, client, tabs, reopening, moved.sessionId));
  }

  /** The window's start may open the terminal's tab too, and the saved layout would drop one opened before it, so this waits for both. */
  private static async openMovedOnceAsync(context: IWindowPartContext, client: TerminalRuntimeClient, tabs: TerminalTabRecord, reopening: Promise<void>,
    sessionId: string): Promise<void> {
    await reopening;
    if (!Object.isNull(await context.listOpenDocumentsAsync(Resources.sessionDocument)))
      await client.openTabsAsync([sessionId], null, t => !tabs.has(t) && !tabs.hasClosed(t), false);
  }

  private static async reopenAsync(context: IWindowPartContext, client: TerminalRuntimeClient, shells: TerminalShellMenu,
    tabs: TerminalTabRecord): Promise<void> {
    // An app that takes New Terminal opens its own first terminal.
    const opensFirst: boolean = !TerminalNew.isProvided;
    let reopened: readonly string[] | null = null;
    await TerminalWindowPart.restoreAsync(context, client, tabs.areDocuments);
    if (!TerminalNew.isProvided) {
      // The terminals that run are still there after a reload, also when the last run's don't come back.
      if (tabs.areDocuments || TerminalWindowPart.restoresTerminals(context))
        try {
          reopened = await client.listTabTerminalsAsync(TerminalOwners.shown);
          await client.openTabsAsync(reopened);
        }
        catch (error) {
          context.log(Resources.formatReopenFailed(error));
          return;
        }
    }
    if (tabs.areDocuments)
      void TerminalWindowPart.settleDocumentsAsync(context, client, shells, tabs, reopened, opensFirst);
  }

  /** Settles the tabs the saved layout holds, and opens a first terminal when no tab opened. `reopened` is null when the window reopens none, and then no tab stays but those opened since. */
  private static async settleDocumentsAsync(context: IWindowPartContext, client: TerminalRuntimeClient, shells: TerminalShellMenu,
    tabs: TerminalTabRecord, reopened: readonly string[] | null, opensFirst: boolean): Promise<void> {
    let kept: readonly string[];
    let live: readonly string[];
    try {
      const open: readonly string[] | null = await context.listOpenDocumentsAsync(Resources.sessionDocument);
      if (Object.isNull(open))
        return;
      kept = open;
      // Terminals opened and closed while the layout loaded, so only a list asked for after it tells which of its tabs are stale.
      live = Object.isNull(reopened) ? [] : await client.listTabTerminalsAsync(TerminalOwners.shown);
    }
    catch (error) {
      context.log(Resources.formatReopenFailed(error));
      return;
    }
    for (const sessionId of kept)
      if (!live.includes(sessionId) && !tabs.has(sessionId))
        context.forgetDocument(Resources.sessionDocument, sessionId);
    try {
      await client.openTabsAsync((reopened ?? []).filter(t => tabs.has(t) && live.includes(t) && !kept.includes(t)), null, t => tabs.has(t));
      // One the person asked for meanwhile is the first, unless it fails or its owner isn't shown any more.
      await tabs.settleAsync();
      if (opensFirst && !tabs.hasOpened)
        await TerminalWindowPart.openNewAsync(context, client, shells, tabs, TerminalNewArguments.forNewOwner());
    }
    catch (error) {
      context.log(Resources.formatStartOpenFailed(error));
    }
  }

  private static restoresTerminals(context: IWindowPartContext): boolean {
    return context.readSetting(Resources.restoreTerminalsSetting) !== false;
  }

  private static async startWindowAsync(context: IWindowPartContext, client: TerminalRuntimeClient): Promise<void> {
    try {
      await client.startWindowAsync();
    }
    catch (error) {
      context.log(Resources.formatWindowStartFailed(error));
    }
    await TerminalWindowPart.showOwnerAsync(context, client);
  }

  private static async showOwnerAsync(context: IWindowPartContext, client: TerminalRuntimeClient): Promise<void> {
    try {
      await client.showOwnerAsync(TerminalOwners.shown);
    }
    catch (error) {
      context.log(Resources.formatShowOwnerFailed(error));
    }
  }

  /** An app that takes New Terminal has the last run's terminals left alone, but the runtime still hears that each window shows its own. */
  private static async restoreAsync(context: IWindowPartContext, client: TerminalRuntimeClient, areDocuments: boolean): Promise<void> {
    if (TerminalNew.isProvided && !areDocuments)
      return;
    try {
      await client.restoreAsync(TerminalNew.isProvided ? null : TerminalWindowPart.restoresTerminals(context));
    }
    catch (error) {
      context.log(Resources.formatRestoreFailed(error));
    }
  }

  private static async loadPanelAsync(): Promise<Type<unknown>> {
    return (await import("../components/terminal-panel/terminal-panel.component.ts")).TerminalPanelComponent;
  }

  private static async loadSessionAsync(): Promise<Type<unknown>> {
    return (await import("../components/terminal-session/terminal-session.component.ts")).TerminalSessionComponent;
  }
}
