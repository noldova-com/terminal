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
import { CommandContribution, ContentPadding, DockSide, DocumentContribution, MenuRowContribution, SettingsPageContribution, ViewContribution, type IWindowPart, type IWindowPartContext } from "@noldova/desktop.window";
import { TerminalName, TerminalNames, TerminalReference, TerminalRunEnded, TerminalSummary } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { TerminalFeature } from "../enums/terminal-feature.ts";
import { TerminalNewArguments } from "../models/terminal-new-arguments.ts";
import { TerminalTabKey } from "../models/terminal-tab-key.ts";
import { CommandList } from "./command-list.ts";
import { CommandNotices } from "./command-notices.ts";
import { DiskNote } from "./disk-note.ts";
import { LocalAi } from "./local-ai.ts";
import { PreparedTerminal } from "./prepared-terminal.ts";
import { type ConnectedMachine, Machines } from "./machines.ts";
import { PaneActions } from "./pane-actions.ts";
import { RecentCommands } from "./recent-commands.ts";
import { RunningCommands } from "./running-commands.ts";
import { TerminalBroadcast } from "./terminal-broadcast.ts";
import { TerminalBroadcastControls } from "./terminal-broadcast-controls.ts";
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
  private broadcastControls: TerminalBroadcastControls | null = null;
  private stopFollowingMenus: () => void = () => undefined;
  private activation: number = 0;

  public readonly moduleId: string = Resources.moduleId;
  public readonly padding: ContentPadding = ContentPadding.None;

  public async activateAsync(context: IWindowPartContext): Promise<void> {
    const client: TerminalRuntimeClient = new TerminalRuntimeClient(context);
    const activation: number = ++this.activation;
    const serving: Promise<void> = TerminalWindowPart.startWindowAsync(context, client).then(() => {
      if (this.activation === activation)
        this.stopServing = TerminalPart.serve(context);
    });
    const shells: TerminalShellMenu = new TerminalShellMenu(context);
    this.rejoinAsync = async () => {
      await TerminalWindowPart.showOwnerAsync(context, client);
      if (TerminalWindowPart.restoresTerminals(context))
        await TerminalWindowPart.restoreAsync(context, client);
      await client.nameTabsAsync();
    };
    context.registerView(new ViewContribution(Resources.panelView, Resources.panelTitle, Resources.panelIcon, DockSide.Bottom, false,
      () => TerminalWindowPart.loadPanelAsync(), ContentPadding.None));
    if (TerminalStart.has(TerminalFeature.Undo))
      DiskNote.serve(context);
    const running: RunningCommands = new RunningCommands(context);
    TerminalWindowPart.registerTabs(context, client, running);
    const isMac: boolean = navigator.platform.startsWith(Resources.macPlatformPrefix);
    // Outside macOS a plain Ctrl key belongs to the shell, so each of these keys has Shift too.
    const appKey: (onMac: string, elsewhere: string | null) => string | null = (t, u) => !TerminalStart.opensAsDocuments ? null : isMac ? t : u;
    const hasPane: () => boolean = () => !Object.isNull(PaneActions.last);
    context.registerCommand(new CommandContribution(Resources.newCommand, Resources.newTitle, Resources.newIcon, appKey(Resources.newTabKey, Resources.newTabElsewhereKey) ?? Resources.newKey, async commandArguments => {
      const parsed: TerminalNewArguments = TerminalNewArguments.fromJson(commandArguments);
      if (!parsed.isPlain || !await TerminalNew.runAsync())
        await TerminalWindowPart.openNewAsync(context, client, shells, parsed);
      return null;
    }));
    context.registerCommand(new CommandContribution(Resources.newWithShellCommand, Resources.newWithShellTitle, Resources.newIcon, null, async commandArguments => {
      const parsed: TerminalNewArguments = TerminalNewArguments.fromJson(commandArguments);
      if (Object.isNull(parsed.shellId))
        throw new ArgumentException(Resources.shellIdRequired, Resources.shellIdArgument);
      await TerminalWindowPart.openNewAsync(context, client, shells, parsed);
      void Machines.current?.readOpenAsync();
      return null;
    }, t => !Object.isNull(TerminalNewArguments.fromJson(t).shellId)));
    context.registerCommand(new CommandContribution(Resources.toggleCommand, Resources.toggleTitle, Resources.toggleIcon, Resources.toggleKey, async () => {
      if (await TerminalToggle.runAsync())
        return null;
      if (!await TerminalFocus.toggleAsync())
        await TerminalWindowPart.openNewAsync(context, client, shells, TerminalNewArguments.forNewOwner());
      return null;
    }));
    context.registerCommand(new CommandContribution(Resources.restartCommand, Resources.restartTitle, Resources.restartIcon, null, async commandArguments => {
      await TerminalRestartTargets.find(TerminalTabKey.fromArguments(commandArguments))?.restartAsync();
      return null;
    }, undefined, null, t => TerminalRestartTargets.find(TerminalTabKey.fromArguments(t))?.canRestart() ?? false));
    if (TerminalStart.has(TerminalFeature.Elevation)) {
      context.registerCommand(new CommandContribution(Resources.elevateCommand, Resources.elevateTitle, Resources.elevateIcon, null, async commandArguments => {
        await TerminalRestartTargets.findOrUsed(TerminalTabKey.fromArguments(commandArguments))?.elevateAsync();
        return null;
      }, undefined, null, t => !navigator.platform.startsWith(Resources.windowsPlatformPrefix)
        && (TerminalRestartTargets.findOrUsed(TerminalTabKey.fromArguments(t))?.canRestart() ?? false)));
    }
    this.broadcastControls?.end();
    this.broadcastControls = null;
    if (TerminalStart.has(TerminalFeature.Broadcast)) {
      context.registerCommand(new CommandContribution(Resources.broadcastCommand, Resources.broadcastTitle, Resources.broadcastIcon, null, async commandArguments => {
        const sessionId: string | null = TerminalBroadcast.shared.sessionOf(TerminalTabKey.fromArguments(commandArguments));
        if (!Object.isNull(sessionId))
          TerminalBroadcast.shared.toggle(sessionId);
        return null;
      }, undefined, t => TerminalBroadcast.shared.isPicked(TerminalBroadcast.shared.sessionOf(TerminalTabKey.fromArguments(t)) ?? ""),
        t => !Object.isNull(TerminalBroadcast.shared.sessionOf(TerminalTabKey.fromArguments(t)))));
      context.registerCommand(new CommandContribution(Resources.broadcastAllCommand, Resources.broadcastAllTitle, Resources.broadcastIcon, null, async () => {
        TerminalBroadcast.shared.pickAll();
        return null;
      }, () => TerminalBroadcast.shared.canPickAll));
      context.registerCommand(new CommandContribution(Resources.broadcastStopCommand, Resources.broadcastStopTitle, Resources.broadcastStopIcon, null, async () => {
        TerminalBroadcast.shared.stop();
        return null;
      }, () => TerminalBroadcast.shared.isOn, () => TerminalBroadcast.shared.isOn));
      const controls: TerminalBroadcastControls = TerminalBroadcastControls.register(context, TerminalBroadcast.shared);
      this.broadcastControls = controls;
      context.registerCommand(new CommandContribution(Resources.broadcastGroupCommand, Resources.broadcastGroupTitle, Resources.broadcastIcon, null, async commandArguments => {
        controls.toggleGroup(commandArguments);
        return null;
      }, t => controls.canToggleGroup(t), t => controls.isGroupOn(t)));
    }
    if (TerminalStart.has(TerminalFeature.Find)) {
      context.registerCommand(new CommandContribution(Resources.findCommand, Resources.findTitle, Resources.findIcon, appKey(Resources.findKey, Resources.findElsewhereKey), async () => {
        PaneActions.last?.find();
        return null;
      }, hasPane));
      context.registerCommand(new CommandContribution(Resources.findNextCommand, Resources.findNextTitle, null, appKey(Resources.findNextKey, null), async () => {
        PaneActions.last?.findNext(false);
        return null;
      }, hasPane));
      context.registerCommand(new CommandContribution(Resources.findPreviousCommand, Resources.findPreviousTitle, null, appKey(Resources.findPreviousKey, null), async () => {
        PaneActions.last?.findNext(true);
        return null;
      }, hasPane));
      context.registerCommand(new CommandContribution(Resources.clearCommand, Resources.clearTitle, Resources.clearIcon, appKey(Resources.clearKey, Resources.clearElsewhereKey), async () => {
        PaneActions.last?.clear();
        return null;
      }, hasPane));
    }
    if (TerminalStart.has(TerminalFeature.Commands)) {
      for (const [name, title, key, elsewhereKey, isUp] of [
        [Resources.previousCommandCommand, Resources.previousCommandTitle, Resources.previousCommandKey, Resources.previousCommandElsewhereKey, true],
        [Resources.nextCommandCommand, Resources.nextCommandTitle, Resources.nextCommandKey, Resources.nextCommandElsewhereKey, false]
      ] as const)
        context.registerCommand(new CommandContribution(name, title, null, appKey(key, elsewhereKey), async () => {
          PaneActions.last?.goToCommand(isUp);
          return null;
        }, () => PaneActions.last?.hasCommands(true) === true));
      context.registerCommand(new CommandContribution(Resources.copyOutputCommand, Resources.copyOutputTitle, null, appKey(Resources.copyOutputKey, Resources.copyOutputElsewhereKey), async commandArguments => {
        PaneActions.last?.copyOutput((Object(commandArguments) as Readonly<Record<string, unknown>>)[Resources.aboveArgument] === true);
        return null;
      }, () => PaneActions.last?.hasCommands(false) === true));
    }
    if (TerminalStart.has(TerminalFeature.Commands) || TerminalStart.has(TerminalFeature.Notices)) {
      context.registerCommand(new CommandContribution(Resources.showTabCommand, Resources.showTabTitle, null, null, async commandArguments => {
        const sessionId: string | null = TerminalWindowPart.readSessionId(commandArguments);
        if (!Object.isNull(sessionId))
          await client.openTabsAsync([sessionId]);
        return null;
      }, t => {
        const sessionId: string | null = TerminalWindowPart.readSessionId(t);
        return !Object.isNull(sessionId) && TerminalTabs.isOpen(context, sessionId);
      }));
    }
    const notices: CommandNotices | null = TerminalStart.has(TerminalFeature.Notices) ? new CommandNotices(context) : null;
    if (TerminalStart.has(TerminalFeature.Undo))
      TerminalWindowPart.registerUndo(context);
    context.provideMenuGroup(Resources.shellListGroup, () => shells.listRows());
    if (TerminalStart.has(TerminalFeature.Machines)) {
      context.provideMenuGroup(Resources.sshListGroup, () => shells.sshRows());
      context.provideMenuCount(Resources.sshMenuPlace, () => shells.sshCount());
      TerminalWindowPart.registerMachines(context, running);
    }
    if (TerminalStart.has(TerminalFeature.Commands)) {
      context.provideMenuGroup(Resources.commandMenuGroup, () => PaneActions.ofMenu?.hasCommands(false) === true
        ? [new MenuRowContribution(Resources.copyOutputCommand, PaneActions.ofMenu.isMenuAbove() ? { [Resources.aboveArgument]: true } : {}, Resources.copyOutputLabel, "subject")] : []);
    }
    this.stopFollowingMenus();
    this.stopFollowingMenus = PaneActions.followMenus();
    if (TerminalStart.has(TerminalFeature.LocalAi)) {
      LocalAi.serve(context);
      // Settings leaves out a page that isn't registered, in its search too, and the local AI runs only on a Mac.
      if (isMac)
        context.registerSettingsPage(new SettingsPageContribution("terminal.localAi",
          async () => (await import("../components/local-ai/local-ai.component.ts")).LocalAiComponent));
    }
    context.provideSettingOptions(Resources.defaultShellSetting, () => shells.listOptions());
    void shells.loadAsync();
    context.onEvent(TerminalNames.shellsChangedEvent, () => void shells.loadAsync());
    context.onEvent(TerminalNames.closedEvent, t => {
      try {
        const sessionId: string = TerminalReference.fromJson(t).sessionId;
        notices?.forget(sessionId);
        running.forget(sessionId);
        PreparedTerminal.forget(sessionId);
        TerminalTabs.close(context, sessionId, false);
      }
      catch (error) {
        context.log(Resources.formatClosedFailed(error));
      }
    });
    context.onEvent(TerminalNames.openedEvent,
      t => void TerminalWindowPart.openOwnedAsync(client, t).catch((error: unknown) => context.log(Resources.formatOwnedOpenFailed(error))));
    context.onEvent(TerminalNames.runOpenedEvent, t => TerminalRunNotices.notice(TerminalReference.fromJson(t).sessionId));
    context.onEvent(TerminalNames.runEndedEvent, t => TerminalRunEnds.end(TerminalRunEnded.fromJson(t)));
    context.onEvent(TerminalNames.movedEvent, t => {
      const moved: TerminalSummary = TerminalSummary.fromJson(t);
      if (moved.windowKey === context.windowKey && moved.opensTab)
        void client.openTabsAsync([moved.sessionId], null, undefined, false).catch((error: unknown) => context.log(Resources.formatOwnedOpenFailed(error)));
    });
    context.onEvent(TerminalNames.renamedEvent,
      t => void client.retitleAsync(TerminalName.fromJson(t)).catch((error: unknown) => context.log(Resources.formatRetitleFailed(error))));
    context.onEvent(TerminalNames.restartedEvent, t => void client.retitleAsync(new TerminalName(TerminalReference.fromJson(t).sessionId, null), true)
      .catch((error: unknown) => context.log(Resources.formatRelabelFailed(error))));
    if (TerminalStart.has(TerminalFeature.Commands)) {
      CommandList.serve(context);
      context.registerView(new ViewContribution("terminal.commands", "Commands", "history", DockSide.Left, false,
        async () => (await import("../components/commands/commands.component.ts")).CommandsComponent));
    }
    if (TerminalStart.has(TerminalFeature.Splits)) {
      for (const [name, title, icon, key, elsewhereKey, split] of [["terminal.splitRight", "New Terminal to the Right", "splitscreen_right", "Mod+D", "Ctrl+Shift+D", "desktop.splitTabRight"],
        ["terminal.splitDown", "New Terminal Below", "splitscreen_bottom", "Mod+Shift+D", "Ctrl+Shift+E", "desktop.splitTabDown"]] as const)
        context.registerCommand(new CommandContribution(name, title, icon, appKey(key, elsewhereKey), async () => {
          await TerminalWindowPart.openBesideAsync(context, client, split);
          return null;
        }));
    }
    await Promise.all([serving, TerminalWindowPart.reopenAsync(context, client, shells)]);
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
    PreparedTerminal.forgetAll();
    this.stopFollowingMenus();
    this.broadcastControls?.end();
    this.broadcastControls = null;
    TerminalLaunchEnds.detachAll();
    TerminalListeners.detachAll();
    TerminalRunEnds.detachAll();
  }

  private static readSessionId(commandArguments: unknown): string | null {
    const sessionId: unknown = (Object(commandArguments) as Readonly<Record<string, unknown>>)[Resources.sessionIdArgument];
    return Object.isString(sessionId) ? sessionId : null;
  }

  private static registerUndo(context: IWindowPartContext): void {
    for (const name of [Resources.showChangesCommand, Resources.recentChangesCommand]) {
      context.registerCommand(new CommandContribution(name, Resources.showChangesTitle, Resources.showChangesIcon, null, async commandArguments => {
        RecentCommands.open(commandArguments);
        return null;
      }, t => RecentCommands.has(t)));
    }
    context.provideMenuGroup(Resources.recentListGroup, () => RecentCommands.rows());
    try {
      context.provideUndo({ canUndo: () => RecentCommands.canUndo(), undoAsync: async () => void RecentCommands.undo() });
    }
    catch (error) {
      context.log(Resources.formatUndoNotProvided(error));
    }
  }

  private static registerMachines(context: IWindowPartContext, running: RunningCommands): void {
    const machines: Machines = Machines.serve(context);
    context.registerView(new ViewContribution("terminal.machines", "Machines", "dns", DockSide.Left, false,
      async () => (await import("../components/machines/machines.component.ts")).MachinesComponent));
    const connectionOf: (commandArguments: JsonValue) => ConnectedMachine | null = t => {
      const sessionId: string | null = TerminalTabKey.fromArguments(t)?.instance ?? null;
      return Object.isNull(sessionId) ? null : machines.connectionOf(sessionId, running.commandOf(sessionId));
    };
    context.registerCommand(new CommandContribution("terminal.saveMachine", "Save a machine", "dns", null, async t => {
      await machines.saveOrChangeAsync(connectionOf(t));
      return null;
    }));
    // A command that still runs after a second may be an ssh under another name.
    running.onLasting(() => void machines.readOpenAsync());
    context.provideMenuGroup("terminal.tabMachine", t => {
      const connected: ConnectedMachine | null = connectionOf(t);
      return Object.isNull(connected) ? [] : [new MenuRowContribution("terminal.saveMachine", t, "saved" in connected ? "Change This Machine…" : "Save This Machine…", "dns")];
    });
  }

  private static registerTabs(context: IWindowPartContext, client: TerminalRuntimeClient, running: RunningCommands): void {
    const closeTerminal: (sessionId: string) => void =
      t => void client.closeAsync(t).catch((error: unknown) => context.log(Resources.formatCloseFailed(error)));
    const renameTerminal: (sessionId: string, title: string) => void =
      (sessionId, title) => void client.renameAsync(sessionId, title).catch((error: unknown) => context.log(Resources.formatRenameFailed(error)));
    if (TerminalStart.opensAsDocuments) {
      context.registerDocument(new DocumentContribution(Resources.sessionDocument, () => TerminalWindowPart.loadSessionAsync(), ContentPadding.None,
        { tabRowPlace: Resources.tabRowPlace, isRenamable: true }));
      context.registerCloseCheck(Resources.sessionDocument, t => running.mayCloseAsync(t));
      context.onDocumentClosed(Resources.sessionDocument, closeTerminal);
      context.onTabRenamed(Resources.sessionDocument, renameTerminal);
      return;
    }
    context.registerView(new ViewContribution(TerminalNames.sessionView, Resources.panelTitle, Resources.panelIcon, DockSide.Bottom, false,
      () => TerminalWindowPart.loadSessionAsync(), ContentPadding.None, { hasInstances: true, tabRowPlace: Resources.tabRowPlace, isRenamable: true }));
    context.onViewClosed(TerminalNames.sessionView, closeTerminal);
    context.onTabRenamed(TerminalNames.sessionView, renameTerminal);
  }

  private static async openNewAsync(context: IWindowPartContext, client: TerminalRuntimeClient, shells: TerminalShellMenu, options: TerminalNewArguments): Promise<void> {
    const owner: string | null = options.takesNewOwner ? TerminalOwners.readNewOwner() : options.owner;
    let sessionId: string;
    try {
      sessionId = await client.openAsync(options.shellId, options.folder, false, owner);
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

  /** Opens a terminal with the shell and the folder of the one used last, and moves its tab beside it. */
  private static async openBesideAsync(context: IWindowPartContext, client: TerminalRuntimeClient, split: string): Promise<void> {
    const kind: string = TerminalTabs.kind;
    const usedId: string | null = TerminalRestartTargets.usedInstance(kind);
    const used: TerminalSummary | undefined = Object.isNull(usedId) ? undefined : (await client.listAsync()).find(t => t.sessionId === usedId);
    const owner: string | null = used?.owner ?? null;
    const folder: string | null = Object.isUndefined(used) ? null
      : (await context.requestAsync("terminal.currentFolder", { sessionId: used.sessionId }) as { readonly folder: string | null }).folder;
    const sessionId: string = await client.openAsync(used?.shellId ?? null, folder, false, owner).catch((error: unknown) => {
      if (Object.isUndefined(used) || !TerminalRuntimeClient.isNotFound(error))
        throw error;
      return client.openAsync(null, null, false, owner);
    });
    await client.openTabsAsync([sessionId], null, undefined, true, null, true, usedId);
    if (Object.isUndefined(used))
      return;
    const tabKind: string = kind === Resources.sessionDocument ? Resources.documentTabKind : Resources.viewTabKind;
    try {
      await context.runCommandAsync(split, { [Resources.tabArgument]: [tabKind, kind, sessionId].join(Resources.tabKeySeparator) });
    }
    catch (error) {
      context.log(`The new terminal stays a tab, since it couldn't be put beside the other one: ${error}`);
    }
  }

  private static async openOwnedAsync(client: TerminalRuntimeClient, payload: JsonValue): Promise<void> {
    const summary: TerminalSummary = TerminalSummary.fromJson(payload);
    const owner: string | null = summary.owner;
    if (!Object.isNull(owner) && owner === TerminalOwners.shown && summary.opensTab)
      await client.openTabsAsync([summary.sessionId], null, () => owner === TerminalOwners.shown, false);
  }

  private static async reopenAsync(context: IWindowPartContext, client: TerminalRuntimeClient, shells: TerminalShellMenu): Promise<void> {
    if (!TerminalWindowPart.restoresTerminals(context))
      return;
    await TerminalWindowPart.restoreAsync(context, client);
    let reopened: readonly string[];
    try {
      reopened = await client.listTabTerminalsAsync(TerminalOwners.shown);
      await client.openTabsAsync(reopened);
    }
    catch (error) {
      context.log(Resources.formatReopenFailed(error));
      return;
    }
    if (TerminalStart.opensAsDocuments)
      void TerminalWindowPart.settleDocumentsAsync(context, client, shells, reopened);
  }

  private static async settleDocumentsAsync(context: IWindowPartContext, client: TerminalRuntimeClient, shells: TerminalShellMenu,
    reopened: readonly string[]): Promise<void> {
    let listed: readonly string[] | null;
    try {
      listed = await context.listOpenDocumentsAsync(Resources.sessionDocument);
    }
    catch (error) {
      context.log(Resources.formatReopenFailed(error));
      return;
    }
    if (Object.isNull(listed))
      return;
    const open: readonly string[] = listed;
    for (const sessionId of open)
      if (!reopened.includes(sessionId))
        context.forgetDocument(Resources.sessionDocument, sessionId);
    try {
      if (reopened.length > 0)
        await client.openTabsAsync(reopened.filter(t => !open.includes(t)));
      else
        await TerminalWindowPart.openNewAsync(context, client, shells, TerminalNewArguments.forNewOwner());
    }
    catch (error) {
      context.log(Resources.formatStartOpenFailed(error));
    }
    if (TerminalPart.context === context)
      await PreparedTerminal.prepareAsync(context, reopened);
  }

  private static restoresTerminals(context: IWindowPartContext): boolean {
    return context.readSetting(Resources.restoreTerminalsSetting) !== false && !TerminalNew.isProvided;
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

  private static async restoreAsync(context: IWindowPartContext, client: TerminalRuntimeClient): Promise<void> {
    try {
      await client.restoreAsync();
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
