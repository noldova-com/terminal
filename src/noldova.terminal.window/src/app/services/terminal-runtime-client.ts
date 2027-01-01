/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { JsonException, type JsonValue } from "@noldova/context.json";
import { FailureCode } from "@noldova/desktop.protocol";
import type { IWindowPartContext } from "@noldova/desktop.window";
import { Resources as ProtocolResources, TerminalChangeFolderParams, TerminalFolderChanged, TerminalLaunched, TerminalLaunchParams, TerminalName, TerminalNames, TerminalOpenParams, TerminalReference, TerminalRestartParams, TerminalRestoreParams, TerminalRunOutput, TerminalRunOutputParams, TerminalRunParams, TerminalRunResult, TerminalSessions, TerminalShowOwnerParams,
  type TerminalShellKind, TerminalSize, type TerminalSummary, TerminalWriteParams } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import type { TerminalRunTarget } from "../models/terminal-run-target.ts";
import { TerminalTabLabel } from "../models/terminal-tab-label.ts";
import { TerminalFocus } from "./terminal-focus.ts";
import { TerminalRestartTargets } from "./terminal-restart-targets.ts";
import { TerminalStartFolder } from "./terminal-start-folder.ts";
import { TerminalTabs } from "./terminal-tabs.ts";

export class TerminalRuntimeClient {
  private static readonly unnamedByWindow: WeakMap<IWindowPartContext, Set<string>> = new WeakMap<IWindowPartContext, Set<string>>();
  private static readonly launchTitlesByWindow: WeakMap<IWindowPartContext, Map<string, string>> = new WeakMap<IWindowPartContext, Map<string, string>>();
  /** The size each window's terminals had last, in a tab and in the panel, at which the next one there opens. */
  private static readonly tabSizes: WeakMap<IWindowPartContext, TerminalSize> = new WeakMap<IWindowPartContext, TerminalSize>();
  private static readonly panelSizes: WeakMap<IWindowPartContext, TerminalSize> = new WeakMap<IWindowPartContext, TerminalSize>();
  private readonly context: IWindowPartContext;
  private readonly unnamed: Set<string>;
  private readonly launchTitles: Map<string, string>;
  private readonly retitles: Map<string, number> = new Map<string, number>();

  public constructor(context: IWindowPartContext) {
    this.context = context;
    let unnamed: Set<string> | undefined = TerminalRuntimeClient.unnamedByWindow.get(context);
    if (Object.isUndefined(unnamed)) {
      unnamed = new Set<string>();
      TerminalRuntimeClient.unnamedByWindow.set(context, unnamed);
    }
    this.unnamed = unnamed;
    let launchTitles: Map<string, string> | undefined = TerminalRuntimeClient.launchTitlesByWindow.get(context);
    if (Object.isUndefined(launchTitles)) {
      launchTitles = new Map<string, string>();
      TerminalRuntimeClient.launchTitlesByWindow.set(context, launchTitles);
    }
    this.launchTitles = launchTitles;
  }

  /** `isShown` tells that the asking window shows the terminal at once, so that its shell can wait for its pane's size where none is known. */
  public async openAsync(shellId: string | null, folder: string | null, isPanelTerminal: boolean = false, owner: string | null = null,
    isShown: boolean = false): Promise<string> {
    const chosen: string | null = shellId ?? this.readDefaultShell();
    try {
      return await this.openWithAsync(chosen, folder, isPanelTerminal, owner, isShown);
    }
    catch (error) {
      if (!Object.isNull(shellId) || Object.isNull(chosen) || !TerminalRuntimeClient.isNotFound(error))
        throw error;
      this.context.log(Resources.formatDefaultShellFailed(chosen, error));
      return this.openWithAsync(null, folder, isPanelTerminal, owner, isShown);
    }
  }

  public async launchAsync(folder: string | null, environment: Readonly<Record<string, string>>, notice: string | null,
    command: string | null = null, opensTab: boolean = true, shellKinds: readonly TerminalShellKind[] = [], keepsAlive: boolean = false): Promise<TerminalLaunched> {
    const chosen: string | null = this.readDefaultShell();
    try {
      return await this.launchWithAsync(chosen, folder, environment, notice, command, opensTab, shellKinds, keepsAlive);
    }
    catch (error) {
      if (Object.isNull(chosen) || shellKinds.length > 0 || !TerminalRuntimeClient.isNotFound(error))
        throw error;
      this.context.log(Resources.formatDefaultShellFailed(chosen, error));
      return this.launchWithAsync(null, folder, environment, notice, command, opensTab, shellKinds, keepsAlive);
    }
  }

  public async runAsync(owner: string, command: string, folder: string | null, shellKinds: readonly TerminalShellKind[],
    target: TerminalRunTarget | null = null, opensTab: boolean = true): Promise<TerminalRunResult> {
    const params: TerminalRunParams = new TerminalRunParams(owner, command, folder ?? TerminalStartFolder.read(), shellKinds, this.readDefaultShell(),
      this.openingSize(opensTab ? TerminalRuntimeClient.tabSizes : null), this.readStoredLimit(), target?.sessionId ?? null, target?.whenBusy, opensTab);
    return TerminalRunResult.fromJson(await this.context.requestAsync(TerminalNames.runMethod, params.toJson()));
  }

  public async readRunOutputAsync(sessionId: string, runId: string, maximumLines: number): Promise<TerminalRunOutput | null> {
    const output: JsonValue = await this.context.requestAsync(TerminalNames.runOutputMethod,
      new TerminalRunOutputParams(sessionId, runId, maximumLines).toJson());
    return Object.isNull(output) ? null : TerminalRunOutput.fromJson(output);
  }

  public async restartAsync(sessionId: string, size: TerminalSize, isPanelTerminal: boolean = false): Promise<string> {
    const terminal: TerminalSummary | undefined = (await this.listAsync()).find(t => t.sessionId === sessionId);
    if (Object.isUndefined(terminal) || TerminalRuntimeClient.isPersonal(terminal) && !this.isInWindow(terminal))
      return this.openAsync(null, null, isPanelTerminal);
    await this.context.requestAsync(TerminalNames.restartMethod, new TerminalRestartParams(sessionId, size).toJson());
    return sessionId;
  }

  public async writeAsync(sessionId: string, text: string, isEnter: boolean): Promise<void> {
    await this.context.requestAsync(TerminalNames.writeMethod, new TerminalWriteParams(sessionId, text, isEnter).toJson());
  }

  public async changeFolderAsync(sessionId: string, folder: string): Promise<TerminalFolderChanged> {
    return TerminalFolderChanged.fromJson(await this.context.requestAsync(TerminalNames.changeFolderMethod, new TerminalChangeFolderParams(sessionId, folder)
      .toJson()));
  }

  public async closeAsync(sessionId: string): Promise<void> {
    this.unnamed.delete(sessionId);
    this.launchTitles.delete(sessionId);
    this.retitles.delete(sessionId);
    const terminal: TerminalSummary | undefined = (await this.listAsync()).find(t => t.sessionId === sessionId);
    if (Object.isUndefined(terminal) || terminal.isAgentTerminal && Object.isNull(terminal.owner))
      return;
    await this.context.requestAsync(TerminalNames.closeMethod, new TerminalReference(sessionId).toJson());
  }

  public async startWindowAsync(): Promise<void> {
    await this.context.requestAsync(TerminalNames.windowStartedMethod, null);
  }

  public async showOwnerAsync(owner: string | null): Promise<void> {
    const isHidden: boolean = document.visibilityState === Resources.hiddenVisibility;
    await this.context.requestAsync(TerminalNames.showOwnerMethod, new TerminalShowOwnerParams(isHidden ? null : owner, isHidden).toJson());
  }

  public rememberSize(size: TerminalSize, isPanelTerminal: boolean = false): void {
    (isPanelTerminal ? TerminalRuntimeClient.panelSizes : TerminalRuntimeClient.tabSizes).set(this.context, size);
  }

  /** Has the runtime open the last run's terminals again, forget them, or, with null, leave them and only hear how the windows show theirs. */
  public async restoreAsync(restores: boolean | null = true): Promise<void> {
    const params: TerminalRestoreParams = new TerminalRestoreParams(new TerminalSize(Resources.openingColumns, Resources.openingRows),
      this.readDefaultShell(), this.readStoredLimit(), restores, TerminalTabs.areDocuments(this.context));
    await this.context.requestAsync(TerminalNames.restoreMethod, params.toJson());
  }

  public async openTabsAsync(sessionIds: readonly string[], tabGroup: string | null = null, isWanted: (sessionId: string) => boolean = () => true,
    isAsked: boolean = true, title: string | null = null, revealDock: boolean = true, after: string | null = null): Promise<void> {
    if (sessionIds.length === 0)
      return;
    const closed: Set<string> = new Set<string>();
    const stopListening: () => void = this.context.onEvent(TerminalNames.closedEvent, t => {
      try {
        closed.add(TerminalReference.fromJson(t).sessionId);
      }
      catch (error) {
        if (!(error instanceof JsonException))
          throw error;
      }
    });
    const labels: ReadonlyMap<string, TerminalTabLabel> | null = await this.listLabelsAsync().catch((error: unknown) => {
      this.context.log(Resources.formatTabShellsFailed(error));
      return null;
    });
    stopListening();
    for (const sessionId of sessionIds) {
      if (!isWanted(sessionId) || closed.has(sessionId))
        continue;
      const label: TerminalTabLabel | undefined = labels?.get(sessionId);
      if (!Object.isNull(title))
        this.launchTitles.set(sessionId, title);
      const launchTitle: string | null = this.launchTitles.get(sessionId) ?? null;
      if (!isAsked && !TerminalRestartTargets.has(TerminalTabs.kindOf(this.context), sessionId))
        TerminalFocus.openUnasked(sessionId);
      TerminalTabs.open(this.context, sessionId, label?.name ?? launchTitle ?? label?.shellName ?? Resources.panelTitle, this.iconOf(label), tabGroup,
        after, revealDock);
      if (Object.isNull(labels) && Object.isNull(launchTitle))
        this.unnamed.add(sessionId);
    }
    if (!Object.isNull(labels))
      this.nameTabs(labels);
  }

  public async nameTabsAsync(): Promise<void> {
    if (this.unnamed.size === 0)
      return;
    let labels: ReadonlyMap<string, TerminalTabLabel>;
    try {
      labels = await this.listLabelsAsync();
    }
    catch (error) {
      this.context.log(Resources.formatTabShellsFailed(error));
      return;
    }
    this.nameTabs(labels);
  }

  public async renameAsync(sessionId: string, text: string): Promise<void> {
    const name: string = TerminalRuntimeClient.cut(text.trim(), ProtocolResources.maximumTitleLength).trim();
    await this.context.requestAsync(TerminalNames.renameMethod, new TerminalName(sessionId, name === String.empty ? null : name).toJson());
  }

  public async retitleAsync(name: TerminalName): Promise<void> {
    const retitle: number = (this.retitles.get(name.sessionId) ?? 0) + 1;
    this.retitles.set(name.sessionId, retitle);
    const title: string | undefined = name.name ?? this.launchTitles.get(name.sessionId);
    if (!Object.isUndefined(title)) {
      TerminalTabs.update(this.context, name.sessionId, title);
      return;
    }
    let label: TerminalTabLabel | undefined;
    try {
      label = (await this.listLabelsAsync()).get(name.sessionId);
    }
    catch (error) {
      this.context.log(Resources.formatTabShellsFailed(error));
      this.unnamed.add(name.sessionId);
    }
    if (this.retitles.get(name.sessionId) !== retitle)
      return;
    TerminalTabs.update(this.context, name.sessionId,
      label?.name ?? this.launchTitles.get(name.sessionId) ?? label?.shellName ?? Resources.panelTitle, this.iconOf(label));
  }

  public async listTabTerminalsAsync(shown: string | null): Promise<readonly string[]> {
    return (await this.listAsync())
      .filter(t => Object.isNull(t.owner) ? TerminalRuntimeClient.isPersonal(t) && this.isInWindow(t) : !t.isPanelTerminal && t.opensTab && t.owner === shown)
      .map(t => t.sessionId);
  }

  public async isAgentTerminalAsync(sessionId: string): Promise<boolean> {
    return (await this.listAsync()).find(t => t.sessionId === sessionId)?.isAgentTerminal ?? false;
  }

  public async findPanelTerminalAsync(): Promise<string | null> {
    return (await this.listAsync()).findLast(t => t.isPanelTerminal)?.sessionId ?? null;
  }

  public async listAsync(): Promise<readonly TerminalSummary[]> {
    return TerminalSessions.fromJson(await this.context.requestAsync(TerminalNames.sessionsMethod, null)).sessions;
  }

  public static isNotFound(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === FailureCode.NotFound;
  }

  public static isRefusal(error: unknown): boolean {
    return error instanceof Error && "code" in error && Object.isString(error.code);
  }

  /** Whether a person opened the terminal in a tab, for no owner. */
  private static isPersonal(terminal: TerminalSummary): boolean {
    return Object.isNull(terminal.owner) && !terminal.isAgentTerminal && !terminal.isPanelTerminal && terminal.opensTab;
  }

  private static cut(text: string, maximumLength: number): string {
    let cut: string = String.empty;
    for (const character of text) {
      if (cut.length + character.length > maximumLength)
        break;
      cut += character;
    }
    return cut;
  }

  private async openWithAsync(shellId: string | null, folder: string | null, isPanelTerminal: boolean, owner: string | null, isShown: boolean): Promise<string> {
    const sizes: WeakMap<IWindowPartContext, TerminalSize> = isPanelTerminal ? TerminalRuntimeClient.panelSizes : TerminalRuntimeClient.tabSizes;
    const params: TerminalOpenParams = new TerminalOpenParams(shellId, folder ?? TerminalStartFolder.read(), this.openingSize(sizes), this.readStoredLimit(),
      isPanelTerminal, owner, isShown && !sizes.has(this.context));
    return TerminalReference.fromJson(await this.context.requestAsync(TerminalNames.openMethod, params.toJson())).sessionId;
  }

  private async launchWithAsync(shellId: string | null, folder: string | null, environment: Readonly<Record<string, string>>,
    notice: string | null, command: string | null, opensTab: boolean, shellKinds: readonly TerminalShellKind[], keepsAlive: boolean): Promise<TerminalLaunched> {
    const params: TerminalLaunchParams = new TerminalLaunchParams(shellId, folder ?? TerminalStartFolder.read(),
      this.openingSize(opensTab ? TerminalRuntimeClient.tabSizes : null), this.readStoredLimit(), environment, notice, command, opensTab, shellKinds, keepsAlive);
    return TerminalLaunched.fromJson(await this.context.requestAsync(TerminalNames.launchMethod, params.toJson()));
  }

  /** A shell that starts at its pane's size draws its first prompt only once. Bash 5.3 loses its place in a long prompt that a wider pane makes it draw again. */
  private openingSize(sizes: WeakMap<IWindowPartContext, TerminalSize> | null): TerminalSize {
    return sizes?.get(this.context) ?? new TerminalSize(Resources.openingColumns, Resources.openingRows);
  }

  private readDefaultShell(): string | null {
    const chosen: JsonValue | undefined = this.context.readSetting(Resources.defaultShellSetting);
    return Object.isString(chosen) && chosen.trim() !== String.empty && chosen.length <= ProtocolResources.maximumIdentifierLength ? chosen : null;
  }

  private readStoredLimit(): number {
    const limit: JsonValue | undefined = this.context.readSetting(Resources.outputLimitSetting);
    const bytes: number = Object.isNumber(limit) && Number.isInteger(limit) ? limit * ProtocolResources.storedLimitUnit : Number.NaN;
    return bytes >= ProtocolResources.minimumStoredLimit && bytes <= ProtocolResources.maximumStoredLimit ? bytes : ProtocolResources.defaultStoredLimit;
  }

  private nameTabs(labels: ReadonlyMap<string, TerminalTabLabel>): void {
    for (const sessionId of this.unnamed) {
      const label: TerminalTabLabel | undefined = labels.get(sessionId);
      const title: string | null | undefined = label?.name ?? label?.shellName;
      if (!Object.isUndefined(title) && !Object.isNull(title))
        TerminalTabs.update(this.context, sessionId, title, this.iconOf(label));
    }
    this.unnamed.clear();
  }

  private iconOf(label: TerminalTabLabel | undefined): string {
    return Object.isUndefined(label) || Object.isNull(label.shellName) ? Resources.panelIcon : Resources.shellKindIcons[label.shellKind];
  }

  private async listLabelsAsync(): Promise<ReadonlyMap<string, TerminalTabLabel>> {
    return new Map((await this.listAsync()).map(t => [t.sessionId, new TerminalTabLabel(t.name, t.shellName, t.shellKind)] as const));
  }

  /** Whether a terminal of no owner shows in this window: in an app that opens terminals as documents, each window has its own. */
  private isInWindow(terminal: TerminalSummary): boolean {
    return !TerminalTabs.areDocuments(this.context) || Object.isNull(terminal.windowKey) || terminal.windowKey === this.context.windowKey;
  }
}
