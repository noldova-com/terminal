/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";

import { ArgumentException } from "@noldova/context.exceptions";
import type { JsonValue } from "@noldova/context.json";
import type { EventChannel, ForegroundProcess, IModuleLog, IRuntimePartContext, WorkItem } from "@noldova/desktop.runtime";
import { EndedBy, Resources as ProtocolResources, TerminalAckParams, TerminalChangeDiffParams, TerminalChangeFolderParams, TerminalCommandAdded, TerminalCommandEnded, TerminalCommandRecorded, TerminalCommandReference, TerminalCompleteParams, TerminalCompletion, TerminalDescribeParams, TerminalExit, TerminalExited, TerminalFindCommandsParams, TerminalFolderChanged, TerminalInputParams, TerminalLaunched, TerminalLaunchParams, TerminalLinesParams, TerminalName, TerminalNames, TerminalOpenParams, TerminalOwnerReference, TerminalPaneReference, TerminalReference, TerminalResizeParams, TerminalRestartParams, TerminalRestoreParams, TerminalRunBusy, TerminalRunEnded, TerminalRunEndedBy, TerminalRunOutcome, TerminalRunOutputParams, TerminalRunParams, TerminalRunResult, TerminalSessions, TerminalShellKind, TerminalShells, TerminalShowOwnerParams, TerminalSize, TerminalVisibilityParams, TerminalWriteParams, WindowsPty, type TerminalAttachment, type TerminalCommandDescriptions,  type TerminalLinePage, type TerminalMissingCommands, type TerminalRunOutput } from "@noldova/terminal.protocol";

import type { AiPlace } from "../ai/prompt-ai.ts";
import { AgentTerminalRestartException } from "../exceptions/agent-terminal-restart.exception.ts";
import { HeldReason } from "../enums/held-reason.ts";
import { InputState } from "../enums/input-state.ts";
import { SystemRequirement } from "../enums/system-requirement.ts";
import { ConnectionClosingException } from "../exceptions/connection-closing.exception.ts";
import { DefaultShellNotFoundException } from "../exceptions/default-shell-not-found.exception.ts";
import { ElevationRefusedException } from "../exceptions/elevation-refused.exception.ts";
import { FolderNotFoundException } from "../exceptions/folder-not-found.exception.ts";
import { HostEndedException } from "../exceptions/host-ended.exception.ts";
import { SessionNotFoundException } from "../exceptions/session-not-found.exception.ts";
import { ShellKindNotFoundException } from "../exceptions/shell-kind-not-found.exception.ts";
import { ShellNotFoundException } from "../exceptions/shell-not-found.exception.ts";
import { UnknownMethodException } from "../exceptions/unknown-method.exception.ts";
import { UnsupportedSystemException } from "../exceptions/unsupported-system.exception.ts";
import type { IFileSystemReader } from "../interfaces/i-file-system-reader.ts";
import type { IPtyProcess } from "../interfaces/i-pty-process.ts";
import type { IPtySpawner } from "../interfaces/i-pty-spawner.ts";
import type { OpenedTerminal } from "../machines/connected-machines.ts";
import type { KeptHeader, KeptText } from "../models/kept-text.ts";
import type { ListedCommand } from "../models/listed-command.ts";
import { ElevatedStart } from "../models/elevated-start.ts";
import { HostedTerminal } from "../models/hosted-terminal.ts";
import { KeptCommand } from "../models/kept-command.ts";
import type { MirrorLine } from "../models/mirror-line.ts";
import type { RequestClient } from "../models/request-client.ts";
import type { EnteredInput } from "../models/entered-input.ts";
import { SavedTerminal } from "../models/saved-terminal.ts";
import type { AttachedPty } from "../models/attached-pty.ts";
import { Shell } from "../models/shell.ts";
import type { ShellLaunch } from "../models/shell-launch.ts";
import { ShellOptionsReply } from "../models/shell-options-reply.ts";
import { StartedShell } from "../models/started-shell.ts";
import type { TerminalEvents } from "../models/terminal-events.ts";
import { TerminalFolderKey } from "../models/terminal-folder-key.ts";
import { TerminalInputState } from "../models/terminal-input-state.ts";
import type { TerminalHistoryPaths } from "../models/terminal-history-paths.ts";
import { TerminalOpening } from "../models/terminal-opening.ts";
import { WaitingRun } from "../models/waiting-run.ts";
import { Resources } from "../resources.ts";
import type { ICommandJournal } from "../undo/interfaces/i-command-journal.ts";
import type { CommandDescriber } from "./command-describer.ts";
import { CommandHistory } from "./command-history.ts";
import type { CommandPromptFolder } from "./command-prompt-folder.ts";
import { CommandPromptFolders } from "./command-prompt-folders.ts";
import { UndoFolders } from "../undo/services/undo-folders.ts";
import { CommandRecorder } from "./command-recorder.ts";
import type { CommandTracker } from "./command-tracker.ts";
import type { CompletionSource } from "./completion-source.ts";
import { DeferredPtyProcess } from "./deferred-pty-process.ts";
import type { DiskRoom } from "./disk-room.ts";
import { FailureText } from "./failure-text.ts";
import { FolderChangeLine } from "./folder-change-line.ts";
import { InputStateReader } from "./input-state.reader.ts";
import type { LatestEnvironment } from "./latest-environment.ts";
import type { OutputLog } from "./output-log.ts";
import type { SavedTerminals } from "./saved-terminals.ts";
import type { ShellIntegration } from "./shell-integration.ts";
import type { ShellLocator } from "./shell-locator.ts";
import { SystemRequirements } from "./system-requirements.ts";
import { TerminalAudience } from "./terminal-audience.ts";
import { ClearMark } from "./clear-mark.ts";
import type { KeptOutput } from "./kept-output.ts";
import { KeptOutputFolder } from "./kept-output-folder.ts";
import type { TerminalHistoryFolder } from "./terminal-history-folder.ts";
import { TerminalSession } from "./terminal-session.ts";

export class TerminalHost {
  private readonly spawner: IPtySpawner;
  private readonly fileSystem: IFileSystemReader;
  private readonly integration: ShellIntegration;
  private readonly historyFolder: TerminalHistoryFolder;
  private readonly locator: ShellLocator;
  private readonly inputStates: InputStateReader;
  private readonly windowsPty: WindowsPty | null;
  private readonly environment: LatestEnvironment;
  private readonly homeFolder: string;
  private readonly log: IModuleLog;
  private readonly recorder: CommandRecorder | null;
  private readonly events: TerminalEvents;
  private readonly saved: SavedTerminals;
  private readonly completions: CompletionSource;
  private readonly describer: CommandDescriber;
  private readonly context: IRuntimePartContext;
  private readonly promptFolders: CommandPromptFolders;
  private readonly outputs: KeptOutputFolder | null;
  private readonly commandWork: Map<string, WorkItem> = new Map<string, WorkItem>();
  private readonly foregroundWork: Map<string, string> = new Map<string, string>();
  private readonly foregroundWatches: Map<string, NodeJS.Timeout> = new Map<string, NodeJS.Timeout>();
  private readonly folderKeys: WeakMap<HostedTerminal, TerminalFolderKey> = new WeakMap<HostedTerminal, TerminalFolderKey>();
  private readonly realFolderReads: Map<string, Promise<string | null>> = new Map<string, Promise<string | null>>();
  private readonly sessions: Map<string, HostedTerminal> = new Map<string, HostedTerminal>();
  private readonly commandHistory: CommandHistory = new CommandHistory();
  private readonly disposals: Set<Promise<void>> = new Set<Promise<void>>();
  private readonly opens: Map<Promise<unknown>, TerminalOpening> = new Map<Promise<unknown>, TerminalOpening>();
  private readonly launches: Map<Promise<unknown>, RequestClient> = new Map<Promise<unknown>, RequestClient>();
  private readonly agentSessionOwners: Map<string, string> = new Map<string, string>();
  private readonly audience: TerminalAudience = new TerminalAudience();
  private readonly panelOpenings: Map<number, Promise<TerminalReference>> = new Map<number, Promise<TerminalReference>>();
  private hasEnded: boolean = false;
  private restoring: Promise<void> | null = null;
  private windowKeys: ReadonlySet<string> | null = null;
  private sweeping: Promise<void> = Promise.resolve();
  private readonly startingLasting: Set<string> = new Set<string>();
  private readonly appCloses: Set<Promise<void>> = new Set<Promise<void>>();
  private readonly closings: Map<(terminal: HostedTerminal | TerminalOpening) => boolean, PromiseWithResolvers<void>> =
    new Map<(terminal: HostedTerminal | TerminalOpening) => boolean, PromiseWithResolvers<void>>();
  private readonly closingConnections: Set<number> = new Set<number>();

  public constructor(
    spawner: IPtySpawner,
    fileSystem: IFileSystemReader,
    integration: ShellIntegration,
    historyFolder: TerminalHistoryFolder,
    locator: ShellLocator,
    platform: string,
    osRelease: string,
    environment: LatestEnvironment,
    homeFolder: string,
    log: IModuleLog,
    events: TerminalEvents,
    saved: SavedTerminals,
    completions: CompletionSource,
    journal: ICommandJournal | null,
    describer: CommandDescriber,
    context: IRuntimePartContext,
    promptFolders: CommandPromptFolders,
    outputs: KeptOutputFolder | null = null,
    room: DiskRoom | null = null) {
    this.spawner = spawner;
    this.fileSystem = fileSystem;
    this.integration = integration;
    integration.onSuggestingChanged(t => {
      if (!t)
        this.commandHistory.clear();
    });
    this.historyFolder = historyFolder;
    this.locator = locator;
    this.inputStates = new InputStateReader(platform as NodeJS.Platform);
    this.windowsPty = platform === Resources.windowsPlatform
      ? new WindowsPty(TerminalHost.readWindowsBuild(osRelease))
      : null;
    this.environment = environment;
    this.homeFolder = homeFolder;
    this.log = log;
    this.events = events;
    this.saved = saved;
    this.completions = completions;
    this.recorder = Object.isNull(journal) ? null : new CommandRecorder(journal, new UndoFolders(homeFolder, platform, process.env),
      () => context.settings.read(Resources.undoSetting) !== false, log, t => this.publishRecorded(t), () => room?.isLow !== true);
    context.settings.onChanged(Resources.undoSetting, () => this.recorder?.forgetWhenOff());
    context.settings.onChanged(Resources.undoIgnoreFilesSetting, () => this.recorder?.renew());
    room?.onChanged(() => {
      this.recorder?.renew();
      this.recorder?.limit();
    });
    for (const setting of [Resources.undoSizeSetting, Resources.undoDaysSetting])
      context.settings.onChanged(setting, () => this.recorder?.limit());
    locator.onHostsChanged(() => void this.publishShellsAsync());
    this.describer = describer;
    this.context = context;
    this.promptFolders = promptFolders;
    this.outputs = outputs;
    for (const setting of [Resources.keepOutputSetting, Resources.keepSshOutputSetting, Resources.restoreTerminalsSetting])
      context.settings.onChanged(setting, () => void outputs?.followSettingsAsync());
  }

  public get usesConPty(): boolean {
    return !Object.isNull(this.windowsPty);
  }

  public async handleAsync(method: string, payload: JsonValue, client: RequestClient): Promise<JsonValue> {
    this.audience.see(client);
    switch (method) {
      case TerminalNames.shellsMethod:
        return await this.readShellsAsync();
      case TerminalNames.openMethod:
        return (await this.openAsync(TerminalOpenParams.fromJson(payload), client)).toJson();
      case TerminalNames.closeMethod:
        await this.closeAsync(TerminalReference.fromJson(payload).sessionId, client);
        return null;
      case TerminalNames.restartMethod:
        await this.restartAsync(TerminalRestartParams.fromJson(payload), client);
        return null;
      case TerminalNames.elevateMethod:
        await this.elevateAsync(TerminalRestartParams.fromJson(payload), client);
        return null;
      case TerminalNames.sessionsMethod:
        return new TerminalSessions(this.terminals
          .filter(t => t.isReachedBy(client.connection, client.isApp))
          .map(t => t.session.toSummary(t.folder, !Object.isNull(t.ownerSessionId), t.isPanelTerminal, t.owner, t.opensTab, t.name, t.shell.name, t.windowKey)))
          .toJson();
      case TerminalNames.attachMethod:
        return (await this.attachAsync(TerminalPaneReference.fromJson(payload), client)).toJson();
      case TerminalNames.inputMethod:
        this.input(TerminalInputParams.fromJson(payload), client);
        return null;
      case TerminalNames.writeMethod:
        await this.writeAsync(TerminalWriteParams.fromJson(payload), client);
        return null;
      case TerminalNames.changeFolderMethod:
        return (await this.changeFolderAsync(TerminalChangeFolderParams.fromJson(payload), client)).toJson();
      case TerminalNames.resizeMethod:
        this.resize(TerminalResizeParams.fromJson(payload), client);
        return null;
      case TerminalNames.ackMethod:
        this.acknowledge(TerminalAckParams.fromJson(payload), client);
        return null;
      case TerminalNames.visibilityMethod:
        this.setVisible(TerminalVisibilityParams.fromJson(payload), client);
        return null;
      case TerminalNames.detachMethod:
        this.detach(TerminalPaneReference.fromJson(payload), client);
        return null;
      case TerminalNames.linesMethod:
        return (await this.readLinesAsync(TerminalLinesParams.fromJson(payload), client)).toJson();
      case TerminalNames.restoreMethod:
        await this.restoreAsync(TerminalRestoreParams.fromJson(payload), client);
        return null;
      case TerminalNames.closeOwnerMethod:
        await this.closeOwnerAsync(TerminalOwnerReference.fromJson(payload).owner, client);
        return null;
      case TerminalNames.launchMethod:
        return (await this.trackLaunchAsync(this.trackAsync(this.launchAsync(TerminalLaunchParams.fromJson(payload), client),
          new TerminalOpening(null, client.connection)), client))
          .toJson();
      case TerminalNames.runMethod: {
        const params: TerminalRunParams = TerminalRunParams.fromJson(payload);
        return (await this.runAfterClosesAsync(params, client)).toJson();
      }
      case TerminalNames.runOutputMethod:
        return (await this.readRunOutputAsync(TerminalRunOutputParams.fromJson(payload), client))?.toJson() ?? null;
      case TerminalNames.renameMethod:
        this.rename(TerminalName.fromJson(payload), client);
        return null;
      case TerminalNames.completeMethod:
        return (await this.completeAsync(TerminalCompleteParams.fromJson(payload), client)).toJson();
      case TerminalNames.findCommandsMethod:
        return (await this.findCommandsAsync(TerminalFindCommandsParams.fromJson(payload), client)).toJson();
      case TerminalNames.commandChangesMethod: {
        const command: TerminalCommandReference = TerminalCommandReference.fromJson(payload);
        this.findHosted(command.sessionId, client);
        return (await this.recorder?.changesAsync(command.sessionId, command.entryId))?.toJson() ?? null;
      }
      case TerminalNames.changeDiffMethod: {
        const change: TerminalChangeDiffParams = TerminalChangeDiffParams.fromJson(payload);
        this.findHosted(change.sessionId, client);
        return (await this.recorder?.diffAsync(change.sessionId, change.entryId, change.path))?.toJson() ?? null;
      }
      case TerminalNames.undoMethod: {
        const command: TerminalCommandReference = TerminalCommandReference.fromJson(payload);
        this.findHosted(command.sessionId, client);
        return (await this.recorder?.undoAsync(command.sessionId, command.entryId))?.toJson() ?? null;
      }
      case TerminalNames.describeMethod:
        return (await this.describeAsync(TerminalDescribeParams.fromJson(payload), client)).toJson();
      case TerminalNames.windowStartedMethod:
        if (!Object.isNull(client.window)) {
          this.detachLeftPanes(t => t.connection === client.connection && t.window === client.window && t.page !== client.page);
          await this.endLaunchesWithoutTabAsync(client.connection, client.window, client.page);
        }
        return null;
      case TerminalNames.showOwnerMethod: {
        const shown: TerminalShowOwnerParams = TerminalShowOwnerParams.fromJson(payload);
        this.audience.show(client, shown.owner, shown.isHidden);
        this.startUnshownShells();
        return null;
      }
      default:
        throw new UnknownMethodException(method);
    }
  }

  public letGoStrayShellsAsync(): Promise<void> {
    this.sweeping = this.letGoStrayAtStartAsync();
    return this.sweeping;
  }

  public async endAllAsync(): Promise<void> {
    this.hasEnded = true;
    this.locator.close();
    for (const terminal of this.terminals) {
      terminal.cancelCommand();
      this.endRun(terminal, TerminalRunEndedBy.TerminalEnded, null);
    }
    const terminals: readonly HostedTerminal[] = this.terminals;
    this.sessions.clear();
    const keepsShells: boolean = this.keepsShells();
    await Promise.all(terminals.map(t => t.session.keepLastAsync()));
    await Promise.all(terminals.map(t => {
      if (t.hasLastingShell && keepsShells)
        return this.disposeAsync(t.session);
      this.letGoLasting(t);
      return this.endAsync(t.session);
    }));
    await Promise.all(this.disposals);
    await this.sweeping;
    await this.historyFolder.removeAsync();
    await this.recorder?.closeAsync();
    try {
      await this.integration.disposeAsync();
    }
    catch (error: unknown) {
      this.log.write(Resources.formatIntegrationRemovalFailed(FailureText.read(error)));
    }
  }

  public get terminals(): readonly HostedTerminal[] {
    return [...this.sessions.values()];
  }

  /** The terminals this window reaches, with what runs in each. */
  public openedTerminals(client: RequestClient): readonly OpenedTerminal[] {
    return this.terminals.filter(t => t.isReachedBy(client.connection, client.isApp) && !t.session.hasExited)
      .map(t => ({ sessionId: t.session.sessionId, shellId: t.shell.id, pid: t.session.pid }));
  }

  /** What the terminals this window reaches wait for now, in the order asked; one that is gone reads as unknown. */
  public async readInputStatesAsync(sessionIds: readonly string[], client: RequestClient): Promise<readonly TerminalInputState[]> {
    const terminals: readonly (HostedTerminal | null)[] = sessionIds.map(t => this.reachable(t, client));
    // Taken once, since a tab may connect while the others are read.
    const waiting: readonly boolean[] = terminals.map(t => !Object.isNull(t) && !Object.isNull(t.waitingConnection));
    const read: TerminalInputState[] = [...await this.inputStates.readAsync(terminals.filter((_, i) => waiting[i] !== true).map(t => ({
      pid: Object.isNull(t) || t.session.hasExited ? null : t.session.pid,
      looksHidden: !Object.isNull(t) && t.session.looksHidden,
      isSsh: t?.shell.kind === TerminalShellKind.Ssh
    })))];
    return waiting.map(t => t ? new TerminalInputState(InputState.NotConnected, true) : read.shift() ?? new TerminalInputState(InputState.Unknown));
  }

  /** The commands of the terminals this window reaches, as long as their text is kept: the running ones, then the newest. */
  public async listCommandsAsync(client: RequestClient): Promise<readonly (ListedCommand & { readonly sessionId: string; readonly terminal: string })[]> {
    const reached: readonly HostedTerminal[] = this.terminals.filter(t => t.isReachedBy(client.connection, client.isApp));
    const listed = await Promise.all(reached.map(async t => (await t.session.listCommandsAsync())
      .map(u => ({ ...u, sessionId: t.session.sessionId, terminal: t.name ?? t.shell.name }))));
    return listed.flat()
      .sort((a, b) => Number(b.isRunning) - Number(a.isRunning) || (b.endedAt ?? b.startedAt ?? 0) - (a.endedAt ?? a.startedAt ?? 0) || b.commandId - a.commandId)
      .slice(0, Resources.maximumListedCommands);
  }

  public findTerminal(sessionId: string): HostedTerminal | undefined {
    return this.sessions.get(sessionId);
  }

  /** The shell and the folder a question at a terminal's prompt is about, or null for a folder on another computer. */
  public placeOf(sessionId: string, client: RequestClient): AiPlace {
    const terminal: HostedTerminal = this.findHosted(sessionId, client);
    return terminal.shell.kind === TerminalShellKind.Ssh ? { shell: "a shell", folder: null } : { shell: terminal.shell.kind.toLowerCase(), folder: this.currentFolderOf(terminal) };
  }

  public openTerminalAsync(shellId: string | null, folder: string, size: TerminalSize, ownerSessionId: string | null,
    storedLimit: number = ProtocolResources.defaultStoredLimit, note: string | null = null, isPanelTerminal: boolean = false,
    owner: string | null = null, client: RequestClient | null = null, sessionId: string = randomUUID(),
    environment: Readonly<Record<string, string>> | null = null, startsAtFit: boolean = false, opensTab: boolean = true,
    kept: SavedTerminal | null = null, attached: StartedShell | null = null): Promise<HostedTerminal> {
    return this.trackAsync(this.startTerminalAsync(shellId, folder, size, ownerSessionId, storedLimit, note, isPanelTerminal, owner, client, sessionId,
      environment, startsAtFit, opensTab, kept, attached), new TerminalOpening(owner, client?.connection ?? null));
  }

  public bindAgentSession(agentSessionId: string, owner: string): void {
    this.agentSessionOwners.set(agentSessionId, owner);
  }

  public unbindAgentSession(agentSessionId: string): void {
    this.agentSessionOwners.delete(agentSessionId);
  }

  public findAgentSessionOwner(agentSessionId: string): string | null {
    return this.agentSessionOwners.get(agentSessionId) ?? null;
  }

  public async spawnAsync(file: string, args: readonly string[] | string, folder: string, size: TerminalSize,
    environment: Readonly<Record<string, string>> = {}): Promise<IPtyProcess> {
    return this.spawnFromAsync(await this.readEnvironmentAsync(), file, args, folder, size, environment, false);
  }

  public async closeOwnerAsync(owner: string, client: RequestClient | null): Promise<void> {
    const isApp: boolean = Object.isNull(client) || client.isApp;
    if (isApp)
      for (const [agentSessionId, bound] of this.agentSessionOwners)
        if (bound === owner)
          this.agentSessionOwners.delete(agentSessionId);
    const isOwned = (terminal: HostedTerminal | TerminalOpening): boolean => terminal.owner === owner &&
      (Object.isNull(client) || terminal.isReachedBy(client.connection, client.isApp));
    const closed: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    this.closings.set(isOwned, closed);
    try {
      for (const terminal of this.terminals.filter(isOwned))
        terminal.cancelCommand();
      await Promise.allSettled([this.restoring]);
      await this.settleOpensAsync(isOwned);
      this.ensureRunning();
      const owned: readonly HostedTerminal[] = this.terminals.filter(isOwned);
      if (isApp)
        this.saved.forgetOwner(owner);
      for (const terminal of owned)
        this.outputs?.remove(terminal.session.sessionId);
      for (const terminal of owned) {
        this.sessions.delete(terminal.session.sessionId);
        terminal.cancelCommand();
        this.endRun(terminal, TerminalRunEndedBy.TerminalEnded, null);
        this.audience.publish(this.events.closed, terminal, new TerminalReference(terminal.session.sessionId).toJson());
      }
      await Promise.all(owned.map(t => this.endAsync(t.session)));
    }
    finally {
      this.closings.delete(isOwned);
      closed.resolve();
    }
  }

  /** Hears which windows the app has; a set that lives on. A terminal of any other window has no place to show in. */
  public followWindowKeys(keys: ReadonlySet<string>): void {
    this.windowKeys = keys;
  }

  public async closeConnectionAsync(connection: number, window: number | null, forgottenKey: string | null = null): Promise<void> {
    const wasApp: boolean = this.audience.forget(connection, window);
    this.detachLeftPanes(t => t.connection === connection && (Object.isNull(window) || t.window === window));
    this.startUnshownShells();
    if (!Object.isNull(window)) {
      await this.endLaunchesWithoutTabAsync(connection, window, null);
      if (!Object.isNull(forgottenKey))
        await this.leaveWindowAsync(forgottenKey, this.audience.lastKey(connection));
      return;
    }
    const closing: Promise<void> = this.endConnectionAsync(connection, wasApp);
    if (wasApp)
      this.appCloses.add(closing);
    try {
      await closing;
    }
    finally {
      this.appCloses.delete(closing);
    }
  }

  /** A closed window ends its terminals. Where a command runs, nobody was asked, so the terminal goes on in another window. */
  private async leaveWindowAsync(key: string, nextKey: string | null): Promise<void> {
    await Promise.all(this.terminals.filter(t => t.windowKey === key).map(async t => {
      const sessionId: string = t.session.sessionId;
      const isBusy: boolean = !t.session.hasExited && (this.commandWork.has(sessionId) || t.shell.kind === TerminalShellKind.Ssh && Object.isNull(t.waitingConnection));
      if (!isBusy || Object.isNull(nextKey)) {
        await this.closeTerminalAsync(sessionId);
        return;
      }
      t.windowKey = nextKey;
      this.saved.moveToWindow(sessionId, nextKey);
      this.audience.publish(this.events.moved, t,
        t.session.toSummary(t.folder, !Object.isNull(t.ownerSessionId), t.isPanelTerminal, t.owner, t.opensTab, t.name, t.shell.name, nextKey).toJson());
    }));
  }

  public async closeTerminalAsync(sessionId: string): Promise<void> {
    const terminal: HostedTerminal | undefined = this.sessions.get(sessionId);
    if (Object.isUndefined(terminal))
      return;
    this.sessions.delete(sessionId);
    terminal.cancelCommand();
    this.endRun(terminal, TerminalRunEndedBy.TerminalEnded, null);
    this.forgetSaved(sessionId);
    terminal.hasLastingShell = false;
    if (!Object.isNull(terminal.owner))
      this.audience.publish(this.events.closed, terminal, new TerminalReference(sessionId).toJson());
    if ((!await this.stopAsync(terminal.session) || !Object.isNull(terminal.heldExit)) && !Object.isNull(terminal.environment)) {
      terminal.isEndSent = true;
      this.audience.publish(this.events.exited, terminal, new TerminalExited(sessionId, new TerminalExit(null, EndedBy.Close)).toJson());
    }
    await this.disposeAsync(terminal.session);
  }

  private async startTerminalAsync(shellId: string | null, folder: string, size: TerminalSize, ownerSessionId: string | null, storedLimit: number,
    note: string | null, isPanelTerminal: boolean, owner: string | null, client: RequestClient | null, sessionId: string,
    environment: Readonly<Record<string, string>> | null, startsAtFit: boolean, opensTab: boolean, kept: SavedTerminal | null,
    attached: StartedShell | null): Promise<HostedTerminal> {
    const shell: Shell | undefined = await this.locator.findAsync(shellId);
    this.ensureRunning();
    if (Object.isUndefined(shell) || shell.kind === TerminalShellKind.Ssh && !Object.isNull(ownerSessionId))
      throw Object.isNull(shellId) ? new DefaultShellNotFoundException() : new ShellNotFoundException(shellId);
    const isFolder: boolean = await this.fileSystem.isFolderAsync(folder);
    this.ensureRunning();
    if (!isFolder)
      throw new FolderNotFoundException(folder);
    const historyPaths: TerminalHistoryPaths | null = await this.historyFolder.pathsAsync(sessionId);
    this.ensureRunning();
    const isKept: boolean = Object.isNull(ownerSessionId) && client?.isApp === true && Object.isNull(environment);
    const isSsh: boolean = shell.kind === TerminalShellKind.Ssh;
    // Nothing finds a connection again after a restart, so none goes on without the app.
    const isLasting: boolean = isKept && !isSsh && this.keepsShells();
    // No tab signs in to another machine by itself when the app starts.
    const isWaiting: boolean = isSsh && !Object.isNull(kept) && Object.isNull(attached);
    const notes: readonly string[] = [...note?.split(Resources.lineBreaks) ?? [], ...isWaiting ? [Resources.notConnectedNote] : []];
    const text: { readonly output: KeptOutput; readonly old: KeptText | null } | null = isKept ? await this.outputs?.openAsync(sessionId, isSsh) ?? null : null;
    this.ensureRunning();
    if (isLasting)
      this.startingLasting.add(sessionId);
    let started: StartedShell;
    try {
      started = attached ?? await this.startShellAsync(shell, folder, size, notes.length === 0 ? null : notes.join(Resources.lineFeed), environment ?? {}, startsAtFit || isWaiting ? sessionId : null, false, isLasting ? sessionId : null);
    }
    finally {
      this.startingLasting.delete(sessionId);
    }
    const recorder: CommandRecorder | null = isSsh ? null : this.recorder;
    const publish: (channel: EventChannel, payload: JsonValue) => void = (channel, payload) => this.audience.publish(channel, terminal, payload);
    const terminal: HostedTerminal = new HostedTerminal(new TerminalSession(sessionId, shell.id, size, started.process, started.nonce, this.windowsPty, historyPaths, storedLimit, {
      onOutput: t => publish(this.events.output, t.toJson()),
      onExited: t => {
        recorder?.end(t.sessionId);
        this.endCommandWork(t.sessionId);
        this.endRun(terminal, TerminalRunEndedBy.TerminalEnded, null);
        if (terminal.isEndSent)
          return;
        if (terminal.isRestarting) {
          terminal.heldExit = t;
          return;
        }
        if (terminal.hasLastingShell && !this.hasEnded) {
          this.letGoLasting(terminal);
          this.forgetLastingLater(t.sessionId);
        }
        if (this.fallsBack(terminal, t))
          return;
        publish(this.events.exited, t.toJson());
        this.forgetOldestExited();
      },
      onTitleChanged: t => publish(this.events.titleChanged, t.toJson()),
      onCwdChanged: t => {
        recorder?.moveTo(t.sessionId, t.cwd);
        if (isKept && this.isAbsolute(t.cwd) && terminal.countsFolderReport(t.cwd))
          this.keepFolder(terminal, t.cwd);
        publish(this.events.cwdChanged, t.toJson());
      },
      onCommandEnded: t => {
        recorder?.end(t.sessionId);
        this.endCommandWork(t.sessionId);
        this.endLaunchCommand(terminal, t.exitCode);
        this.countRunEnd(terminal, t.exitCode, true);
        publish(this.events.commandEnded, t.toJson());
        this.elevateWaiting(terminal);
      },
      onPromptStarted: t => {
        recorder?.catchUp(t.sessionId);
        this.endCommandWork(t.sessionId);
        const offset: number | null = terminal.launchCommandOffset;
        if (!Object.isNull(offset) && terminal.session.text.readRange(offset, terminal.session.text.endOffset).includes(Resources.lineFeed))
          this.endLaunchCommand(terminal, null);
        this.countRunEnd(terminal, null, false);
        publish(this.events.promptStarted, t.toJson());
      },
      onCommandStarted: t => {
        recorder?.name(t.sessionId, t.command);
        if (this.commandWork.has(t.sessionId))
          this.beginCommandWork(terminal, t.command);
        publish(this.events.commandStarted, t.toJson());
        this.addCommand(shell.id, t.command);
      },
      onOutputStarted: (t, startedAt, isHidden) => {
        recorder?.begin(t, startedAt, isHidden);
        this.beginCommandWork(terminal, t.command);
        publish(this.events.outputStarted, t.toJson());
      },
      onOutputPrinted: t => publish(this.events.outputPrinted, t.toJson()),
      onScreenChanged: t => publish(this.events.screenChanged, t.toJson()),
      onDetached: t => publish(this.events.detached, t.toJson()),
      onLineEntered: t => this.addCommand(shell.id, t),
      onFailed: (id, message) => this.log.write(Resources.formatStartedCommandUnread(id, message)),
      onResizeUnasked: t => this.log.write(Resources.formatResizeUnasked(t)),
      onReplayRead: (_, offsets) => this.adoptReplayed(terminal, offsets),
      onEndFailed: (id, message) => this.log.write(Resources.formatShellEndFailed(id, message))
    }, Resources.maximumAgentTextLength, shell.kind, Object.isNull(ownerSessionId)), shell, folder, ownerSessionId, isPanelTerminal, owner, client?.connection ?? null, environment);
    if (this.usesConPty && shell.kind === TerminalShellKind.CommandPrompt)
      terminal.session.followCommandPromptFolder(async t => !Object.isNull(await this.promptFolders.readLocalOrNullAsync(t)));
    if (!Object.isNull(kept)) {
      terminal.keepFolderReports(kept.shellId === shell.id, kept.folder === folder);
      if (started.replayLength > 0) {
        terminal.session.expectReplay(started.replayLength, started.clearedAt);
        terminal.keptCommands = kept.commands;
      }
    }
    let restored: ReadonlyMap<number, number> = new Map<number, number>();
    if (!Object.isNull(text)) {
      const above: { readonly text: KeptText; readonly note: string } | null = Object.isNull(kept) || Object.isNull(text.old) ? null
        : Object.isNull(attached) ? { text: text.old, note: TerminalHost.toOldTextNote(text.old.header, shell.kind) } : KeptOutputFolder.aboveShell(text.old);
      restored = terminal.session.keepIn(text.output, above?.text ?? null, above?.note ?? String.empty);
      if (isWaiting && Object.isNull(above))
        terminal.session.startUnused();
    }
    terminal.deferredShell = isWaiting ? null : started.deferred;
    terminal.waitingConnection = isWaiting ? started.deferred : null;
    terminal.isLasting = isLasting;
    terminal.hasLastingShell = isLasting;
    terminal.startTemporaryFolder = started.temporaryFolder;
    for (const line of started.printsNote ? [] : notes)
      terminal.session.writeNote(line);
    terminal.opensTab = opensTab;
    terminal.windowKey = kept?.windowKey ?? client?.windowKey ?? null;
    this.sessions.set(sessionId, terminal);
    recorder?.moveTo(sessionId, folder);
    const nonce: string | null = isLasting ? started.nonce : null;
    this.watchForeground(terminal);
    if (isKept)
      this.saved.save(Object.isNull(kept)
        ? new SavedTerminal(sessionId, shell.id, folder, isPanelTerminal, owner, opensTab, null, false, nonce, [], terminal.windowKey)
        : new SavedTerminal(kept.sessionId, kept.shellId, kept.folder, kept.isPanelTerminal, kept.owner, kept.opensTab, kept.name, kept.isFolderReported, nonce, [], terminal.windowKey));
    // A clear counts for the shell it was made in only.
    if (isKept && Object.isNull(attached) && !Object.isNull(kept) && !Object.isNull(kept.cleared))
      this.saved.keepCleared(sessionId, null);
    // Before any window can show the tab, so that the marks are there from the start.
    for (const t of restored.size === 0 ? [] : await recorder?.restoreAsync(sessionId, restored) ?? []) {
      terminal.session.record(t);
      terminal.lastRestored = Math.max(terminal.lastRestored, t.offset);
    }
    if (!isKept && !Object.isNull(ownerSessionId) && !Object.isNull(owner))
      this.audience.publish(this.events.opened, terminal,
        terminal.session.toSummary(folder, true, isPanelTerminal, owner, true, null, shell.name, terminal.windowKey).toJson());
    return terminal;
  }

  private async endLaunchesWithoutTabAsync(connection: number, window: number, page: number | null): Promise<void> {
    await Promise.allSettled([...this.launches].filter(([, t]) => t.connection === connection && t.window === window).map(([t]) => t));
    await Promise.all(this.terminals
      .filter(t => t.connection === connection && t.launcher?.window === window && (Object.isNull(page) || (t.launcher.page !== page && !t.keepsAlive)))
      .map(t => this.closeTerminalAsync(t.session.sessionId)));
  }

  private trackLaunchAsync<TResult>(launching: Promise<TResult>, client: RequestClient): Promise<TResult> {
    this.launches.set(launching, client);
    const settled: () => void = () => void this.launches.delete(launching);
    void launching.then(settled, settled);
    return launching;
  }

  private async endConnectionAsync(connection: number, wasApp: boolean): Promise<void> {
    const isEnding = (terminal: HostedTerminal | TerminalOpening): boolean => Object.isNull(terminal.connection)
      ? wasApp && !Object.isNull(terminal.owner)
      : terminal.connection === connection;
    const closed: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    this.closings.set(isEnding, closed);
    this.closingConnections.add(connection);
    try {
      for (const terminal of this.terminals.filter(isEnding))
        terminal.cancelCommand();
      await Promise.allSettled([this.restoring]);
      await this.settleOpensAsync(isEnding);
      if (this.hasEnded)
        return;
      const ending: readonly HostedTerminal[] = this.terminals.filter(isEnding);
      for (const terminal of ending) {
        this.sessions.delete(terminal.session.sessionId);
        terminal.cancelCommand();
      }
      if (wasApp)
        this.restoring = null;
      const keepsShells: boolean = this.keepsShells();
      await Promise.all(ending.map(t => t.session.keepLastAsync()));
      await Promise.all(ending.map(t => t.hasLastingShell && keepsShells ? this.disposeAsync(t.session) : this.endAsync(t.session)));
    }
    finally {
      this.closings.delete(isEnding);
      this.closingConnections.delete(connection);
      closed.resolve();
    }
  }

  private isClosing(terminal: HostedTerminal | TerminalOpening): boolean {
    return [...this.closings.keys()].some(isTheirs => isTheirs(terminal));
  }

  private endForClose(params: TerminalRunParams, client: RequestClient): TerminalRunResult | null {
    const closing: HostedTerminal | undefined = this.findClosing(params, client);
    return Object.isUndefined(closing) ? null : new TerminalRunResult(closing.session.sessionId, TerminalRunOutcome.Ended);
  }

  private findClosing(params: TerminalRunParams, client: RequestClient): HostedTerminal | undefined {
    return this.terminals.findLast(t => t.owner === params.owner && t.isReachedBy(client.connection, client.isApp) && this.isClosing(t));
  }

  private trackAsync<TResult>(opening: Promise<TResult>, place: TerminalOpening): Promise<TResult> {
    this.opens.set(opening, place);
    const settled: () => void = () => void this.opens.delete(opening);
    void opening.then(settled, settled);
    return opening;
  }

  private async settleOpensAsync(isTheirs: (opening: TerminalOpening) => boolean): Promise<void> {
    await Promise.allSettled([...this.opens].filter(([, t]) => isTheirs(t)).map(([t]) => t));
  }

  private async launchAsync(params: TerminalLaunchParams, client: RequestClient): Promise<TerminalLaunched> {
    if (!Object.isNull(params.folder) && !this.isAbsolute(params.folder))
      throw new ArgumentException(ProtocolResources.formatNotAbsolutePath(ProtocolResources.valueSubject), Resources.folderParameter);
    const folder: string = params.folder ?? this.homeFolder;
    const isFolder: boolean = await this.fileSystem.isFolderAsync(folder);
    this.ensureRunning();
    if (!isFolder)
      return new TerminalLaunched(null, folder);
    let shellId: string | null = params.shellId;
    if (params.shellKinds.length > 0) {
      const shell: Shell | undefined = await this.findShellOfKindsAsync(params.shellKinds, params.shellId);
      this.ensureRunning();
      if (Object.isUndefined(shell))
        throw new ShellKindNotFoundException(params.shellKinds);
      shellId = shell.id;
    }
    const terminal: HostedTerminal = await this.startTerminalAsync(shellId, folder, params.size, null, params.storedLimit, params.notice, false,
      null, client, randomUUID(), params.environment, false, params.opensTab, null, null);
    if (!params.opensTab) {
      terminal.launcher = client;
      terminal.keepsAlive = params.keepsAlive;
    }
    if (!Object.isNull(params.command))
      void this.typeCommandAsync(terminal, params.command)
        .then(t => {
          terminal.launchCommandOffset = terminal.session.text.endOffset;
          if (t !== TerminalRunOutcome.Typed ||
            !terminal.session.commands.hasMarks ||
            Object.isNull(terminal.session.commands.promptEndOffset) ||
            terminal.keyCount !== 0)
            this.endLaunchCommand(terminal, null);
        })
        .catch((error: unknown) => this.log.write(Resources.formatLaunchCommandFailed(terminal.session.sessionId, FailureText.read(error))));
    return new TerminalLaunched(terminal.session.sessionId, null, terminal.shell.kind, terminal.session.hasIntegration);
  }

  private async typeCommandAsync(terminal: HostedTerminal, command: string, isPaste: boolean = false, waitsForFit: boolean = false,
    readRefusal: () => TerminalRunOutcome | null = () => null, folderKeys: string | null = null): Promise<TerminalRunOutcome> {
    const session: TerminalSession = terminal.session;
    const typed: string = isPaste ? command.replace(Resources.leadingBlankLines, String.empty) : command;
    const pending: AbortController = new AbortController();
    terminal.pendingCommand = pending;
    const signal: AbortSignal = pending.signal;
    const inputCount: number = terminal.inputCount;
    const keyCount: number = terminal.keyCount;
    if (waitsForFit) {
      await session.changes.waitUntilAsync(() => session.hasExited || terminal.isSized || terminal.deferredShell?.hasStarted !== false,
        Resources.paneFitWaitMilliseconds, signal);
      if (!signal.aborted && this.sessions.get(session.sessionId) === terminal)
        this.startShell(terminal);
    }
    const startedAt: number = Date.now();
    const isReady = (): boolean => session.hasIntegration ? !Object.isNull(session.commands.promptEndOffset) : session.receivedLength > 0;
    const isStarted = (): boolean => session.hasExited || isReady() || session.commands.isLoaded;
    if (await session.waitForStartAsync(isStarted, signal) && session.text.endOffset > 0)
      await session.changes.waitUntilAsync(isStarted, Resources.integrationWaitMilliseconds, signal);
    const deadline: number = startedAt + Resources.integrationWaitMilliseconds;
    while (!session.hasIntegration && !session.hasExited && Date.now() < deadline) {
      const length: number = session.receivedLength;
      await session.changes.waitUntilAsync(() => session.hasExited || session.receivedLength !== length, Resources.promptSettleMilliseconds, signal);
      if (session.receivedLength === length)
        break;
    }
    if (session.hasIntegration && session.commands.isLoaded)
      await session.changes.waitUntilAsync(() => session.hasExited || isReady(), Resources.shellStartMilliseconds, signal);
    const isEnded = (): boolean => signal.aborted || session.hasExited || this.sessions.get(session.sessionId) !== terminal || this.isClosing(terminal);
    const isBracketed: boolean = isPaste && !isEnded() && await session.isBracketedPasteAsync();
    const outcome: TerminalRunOutcome = isEnded()
      ? TerminalRunOutcome.Ended
      : isPaste &&
        ((waitsForFit ? terminal.keyCount !== keyCount : terminal.inputCount !== inputCount) ||
          !Object.isNull(session.commands.promptEndOffset) && session.readPromptLine() !== String.empty)
        ? TerminalRunOutcome.Input
        : isPaste && !isBracketed && typed.includes(Resources.tabKey)
          ? TerminalRunOutcome.Tab
          : readRefusal() ?? TerminalRunOutcome.Typed;
    if (outcome === TerminalRunOutcome.Typed && !Object.isNull(folderKeys))
      session.sendFolder(folderKeys, command);
    else if (outcome === TerminalRunOutcome.Typed) {
      const text: string = isPaste ? TerminalHost.toPaste(typed, isBracketed) : `${command}${Resources.enterKey}`;
      terminal.typedEnds = isBracketed || !isPaste ? 1 : text.split(Resources.enterKey).length - 1;
      terminal.paste = isBracketed ? typed.replace(Resources.whitespace, String.empty) : String.empty;
      if (isPaste)
        terminal.recordRunInput();
      session.write(text);
    }
    if (terminal.pendingCommand === pending)
      terminal.pendingCommand = null;
    return outcome;
  }

  private endLaunchCommand(terminal: HostedTerminal, exitCode: number | null): void {
    if (Object.isNull(terminal.launchCommandOffset))
      return;
    terminal.launchCommandOffset = null;
    this.audience.publish(this.events.launchCommandEnded, terminal, new TerminalCommandEnded(terminal.session.sessionId, exitCode).toJson());
  }

  private static findEchoEnd(output: string, paste: string): number | null {
    const start: number = output.replace(Resources.whitespace, String.empty).indexOf(paste);
    if (start < 0)
      return null;
    let index: number = 0;
    for (let count: number = 0; count < start + paste.length; index++)
      if (output.charAt(index).trim().length > 0)
        count++;
    return index;
  }

  private static toPaste(command: string, isBracketed: boolean): string {
    const text: string = command.replace(Resources.trailingLineBreaks, String.empty).replace(Resources.pasteLineBreaks, Resources.enterKey);
    return isBracketed ? `${Resources.pasteStart}${text}${Resources.pasteEnd}${Resources.enterKey}` : `${text}${Resources.enterKey}`;
  }

  private async runAfterClosesAsync(params: TerminalRunParams, client: RequestClient): Promise<TerminalRunResult> {
    const place: TerminalOpening = new TerminalOpening(params.owner, client.connection);
    for (;;) {
      if (Object.isNull(params.sessionId) && this.isClosing(place)) {
        const closing: HostedTerminal | undefined = this.findClosing(params, client);
        if (!Object.isUndefined(closing))
          return new TerminalRunResult(closing.session.sessionId, TerminalRunOutcome.Ended);
        if (this.closingConnections.has(client.connection))
          throw new ConnectionClosingException();
        await Promise.allSettled([...this.closings].filter(([isTheirs]) => isTheirs(place)).map(([, closed]) => closed.promise));
      }
      const result: TerminalRunResult | null = await this.trackAsync(this.runAsync(params, client), place);
      if (!Object.isNull(result))
        return result;
    }
  }

  private async runAsync(params: TerminalRunParams, client: RequestClient): Promise<TerminalRunResult | null> {
    await Promise.allSettled([this.restoring]);
    this.ensureRunning();
    if (!Object.isNull(params.sessionId)) {
      const target: HostedTerminal | null = this.findRunTarget(params.sessionId, params, client);
      return Object.isNull(target) || this.isClosing(target)
        ? new TerminalRunResult(params.sessionId, TerminalRunOutcome.Ended)
        : this.runIntoAsync(params, target, client);
    }
    const place: TerminalOpening = new TerminalOpening(params.owner, client.connection);
    if (this.isClosing(place))
      return this.endForClose(params, client);
    const isOwned = (t: HostedTerminal): boolean => t.owner === params.owner &&
      t.isReachedBy(client.connection, client.isApp) &&
      (params.shellKinds.length === 0 || params.shellKinds.includes(t.shell.kind)) &&
      !t.isRunStarting;
    const wanted: string | null = Object.isNull(params.folder) ? null : await this.toRunFolderKeyAsync(params.folder);
    let inFolder: ReadonlySet<HostedTerminal> | null = await this.findInFolderAsync(wanted, isOwned);
    const newest: HostedTerminal | undefined = this.terminals.findLast(t => isOwned(t) && inFolder?.has(t) !== false && (t.isFree || t.isDrawingPrompt));
    if (!Object.isUndefined(newest) && !newest.isFree) {
      await this.waitForPromptAsync(newest);
      inFolder = await this.findInFolderAsync(wanted, isOwned);
    }
    let terminal: HostedTerminal | undefined = this.terminals.findLast(t => isOwned(t) && inFolder?.has(t) !== false && t.isFree);
    const isNew: boolean = Object.isUndefined(terminal);
    if (Object.isUndefined(terminal)) {
      const shell: Shell | undefined = params.shellKinds.length === 0
        ? await this.findFallbackShellAsync(params.shellId)
        : await this.findShellOfKindsAsync(params.shellKinds, params.shellId);
      if (Object.isUndefined(shell) && params.shellKinds.length > 0)
        return new TerminalRunResult(null, TerminalRunOutcome.NoShell);
      if (this.isClosing(place))
        return this.endForClose(params, client);
      terminal = await this.startForPersonAsync(new TerminalOpenParams(shell?.id ?? null, params.folder, params.size, params.storedLimit, false, params.owner),
        client, true, params.opensTab);
      if (this.isClosing(terminal))
        return new TerminalRunResult(terminal.session.sessionId, TerminalRunOutcome.Ended);
      if (!params.opensTab)
        terminal.fitWindow = client;
      this.audience.publish(this.events.opened, terminal,
        terminal.session.toSummary(terminal.folder, false, false, params.owner, terminal.opensTab, terminal.name, terminal.shell.name, terminal.windowKey).toJson());
      this.startIfUnshown(terminal);
    }
    if (!params.opensTab)
      this.events.runOpened.publishTo(client.connection, client.window, new TerminalReference(terminal.session.sessionId).toJson());
    return this.typeRunAsync(terminal, params.command, client, isNew);
  }

  private async waitForPromptAsync(terminal: HostedTerminal): Promise<void> {
    const wasStarting: boolean = terminal.isRunStarting;
    terminal.isRunStarting = true;
    try {
      await terminal.session.changes.waitUntilAsync(() => !terminal.isDrawingPrompt, Resources.promptDrawWaitMilliseconds, terminal.beginInterrupt());
    }
    finally {
      terminal.endInterrupt();
      terminal.isRunStarting = wasStarting;
    }
  }

  private findRunTarget(sessionId: string, params: TerminalRunParams, client: RequestClient): HostedTerminal | null {
    const terminal: HostedTerminal | undefined = this.sessions.get(sessionId);
    return Object.isUndefined(terminal) ||
      !terminal.isReachedBy(client.connection, client.isApp) ||
      !Object.isNull(terminal.ownerSessionId) ||
      terminal.owner !== params.owner ||
      params.shellKinds.length > 0 && !params.shellKinds.includes(terminal.shell.kind)
      ? null
      : terminal;
  }

  private async runIntoAsync(params: TerminalRunParams, terminal: HostedTerminal, client: RequestClient): Promise<TerminalRunResult> {
    const session: TerminalSession = terminal.session;
    if (terminal.isRunStarting)
      return new TerminalRunResult(session.sessionId, TerminalRunOutcome.Busy);
    terminal.isRunStarting = true;
    try {
      const isBusy = (): boolean => !terminal.isFree &&
        !session.hasExited &&
        this.sessions.get(session.sessionId) === terminal &&
        !this.isClosing(terminal);
      if (isBusy() && terminal.isDrawingPrompt) {
        await this.waitForPromptAsync(terminal);
        if (this.sessions.get(session.sessionId) !== terminal)
          return new TerminalRunResult(session.sessionId, TerminalRunOutcome.Ended);
      }
      if (isBusy() && params.whenBusy === TerminalRunBusy.Interrupt && Object.isNull(terminal.pendingCommand)) {
        const isStarted = (): boolean => isBusy() && !Object.isNull(session.commands.runningCommand);
        const signal: AbortSignal = terminal.beginInterrupt();
        const deadline: number = Date.now() + Resources.runInterruptWaitMilliseconds;
        await session.changes.waitUntilAsync(() => !isBusy() || isStarted(), Resources.runInterruptWaitMilliseconds, signal);
        if (isStarted() && await session.waitForCommandAsync(isStarted, deadline, signal)) {
          session.write(Resources.interruptKey);
          await session.changes.waitUntilAsync(() => !isBusy(), Resources.runInterruptWaitMilliseconds, signal);
        }
      }
      if (isBusy())
        return new TerminalRunResult(session.sessionId, TerminalRunOutcome.Busy);
      return await this.typeRunAsync(terminal, params.command, client);
    }
    finally {
      terminal.isRunStarting = false;
      terminal.endInterrupt();
    }
  }

  private static readWindowsBuild(osRelease: string): number {
    const build: number | null = SystemRequirements.readWindowsBuild(osRelease);
    if (Object.isNull(build))
      throw new UnsupportedSystemException(SystemRequirement.WindowsBuild, osRelease);
    return build;
  }

  private async typeRunAsync(terminal: HostedTerminal, command: string, client: RequestClient, waitsForFit: boolean = false): Promise<TerminalRunResult> {
    const session: TerminalSession = terminal.session;
    const outcome: TerminalRunOutcome = await this.typeCommandAsync(terminal, command, true, waitsForFit);
    if (outcome !== TerminalRunOutcome.Typed)
      return new TerminalRunResult(session.sessionId, outcome);
    const runId: string = randomUUID();
    terminal.addRun(runId, session.anchorRunAsync());
    const ended: TerminalRunEnded[] = [];
    const previous: TerminalRunEnded | null = this.endRun(terminal, TerminalRunEndedBy.Command, terminal.waitingRun?.exitCode ?? null, client);
    if (!Object.isNull(previous))
      ended.push(previous);
    if (session.commands.hasMarks && !Object.isNull(session.commands.promptEndOffset))
      terminal.waitingRun = new WaitingRun(runId, client.connection, client.window, terminal.typedEnds, session.text.endOffset,
        terminal.paste);
    else
      ended.push(new TerminalRunEnded(session.sessionId, runId, TerminalRunEndedBy.NoIntegration, null));
    return new TerminalRunResult(session.sessionId, outcome, runId, ended);
  }

  private countRunEnd(terminal: HostedTerminal, exitCode: number | null, isEndMark: boolean): void {
    const run: WaitingRun | null = terminal.waitingRun;
    if (Object.isNull(run))
      return;
    const text: OutputLog = terminal.session.text;
    const output: string = text.readRange(run.offset, text.endOffset);
    const echoEnd: number | null = run.paste.length === 0 ? 0 : TerminalHost.findEchoEnd(output, run.paste);
    if (!isEndMark && (run.isAfterEndMark || Object.isNull(echoEnd) || !output.slice(echoEnd).includes(Resources.lineFeed))) {
      run.isAfterEndMark = false;
      return;
    }
    run.isAfterEndMark = isEndMark;
    run.exitCode = exitCode;
    run.offset = text.endOffset;
    run.paste = String.empty;
    run.remainingEnds--;
    if (run.remainingEnds === 0)
      this.endRun(terminal, TerminalRunEndedBy.Command, exitCode);
  }

  private endRun(terminal: HostedTerminal, endedBy: TerminalRunEndedBy, exitCode: number | null, answered: RequestClient | null = null):
    TerminalRunEnded | null {
    const run: WaitingRun | null = terminal.waitingRun;
    if (Object.isNull(run))
      return null;
    terminal.waitingRun = null;
    const ended: TerminalRunEnded = new TerminalRunEnded(terminal.session.sessionId, run.runId, endedBy, endedBy === TerminalRunEndedBy.Command ? exitCode : null);
    if (!Object.isNull(answered) && answered.connection === run.connection && answered.window === run.window)
      return ended;
    this.events.runEnded.publishTo(run.connection, run.window, ended.toJson());
    return null;
  }

  private async readRunOutputAsync(params: TerminalRunOutputParams, client: RequestClient): Promise<TerminalRunOutput | null> {
    const terminal: HostedTerminal | undefined = this.sessions.get(params.sessionId);
    const runIds: readonly string[] = Object.isUndefined(terminal) ? [] : [...terminal.runs.keys()];
    const index: number = runIds.indexOf(params.runId);
    const run: Promise<MirrorLine> | undefined = terminal?.runs.get(params.runId);
    if (Object.isUndefined(terminal) ||
      Object.isUndefined(run) ||
      !client.isApp ||
      !terminal.isReachedBy(client.connection, true) ||
      !Object.isNull(terminal.ownerSessionId) ||
      terminal.session.hasExited ||
      terminal.isRestarting)
      return null;
    const nextId: string | undefined = runIds[index + 1];
    const next: Promise<MirrorLine> | undefined = Object.isUndefined(nextId) ? undefined : terminal.runs.get(nextId);
    return terminal.session.readRunLinesAsync(await run, Object.isUndefined(next) ? null : await next, params.maximumLines);
  }

  private async findFallbackShellAsync(shellId: string | null): Promise<Shell | undefined> {
    return (Object.isNull(shellId) ? undefined : await this.locator.findAsync(shellId)) ?? await this.locator.findAsync(null);
  }

  private async findShellOfKindsAsync(kinds: readonly TerminalShellKind[], shellId: string | null): Promise<Shell | undefined> {
    const fallback: Shell | undefined = await this.findFallbackShellAsync(shellId);
    return !Object.isUndefined(fallback) && kinds.includes(fallback.kind) ? fallback : await this.locator.findKindAsync(kinds);
  }

  private openAsync(params: TerminalOpenParams, client: RequestClient): Promise<TerminalReference> {
    return this.trackAsync(this.openRequestedAsync(params, client), new TerminalOpening(params.owner, client.connection));
  }

  private async openRequestedAsync(params: TerminalOpenParams, client: RequestClient): Promise<TerminalReference> {
    if (!params.isPanelTerminal)
      return this.openForPersonAsync(params, client);
    await Promise.allSettled([this.restoring]);
    const panel: HostedTerminal | undefined = this.terminals.findLast(t => t.isPanelTerminal && t.isReachedBy(client.connection, client.isApp));
    if (!Object.isUndefined(panel))
      return new TerminalReference(panel.session.sessionId);
    let opening: Promise<TerminalReference> | undefined = this.panelOpenings.get(client.connection);
    if (Object.isUndefined(opening)) {
      opening = this.openForPersonAsync(params, client).finally(() => {
        this.panelOpenings.delete(client.connection);
      });
      this.panelOpenings.set(client.connection, opening);
    }
    return opening;
  }

  private async openForPersonAsync(params: TerminalOpenParams, client: RequestClient): Promise<TerminalReference> {
    return new TerminalReference((await this.startForPersonAsync(params, client)).session.sessionId);
  }

  private async startForPersonAsync(params: TerminalOpenParams, client: RequestClient, startsAtFit: boolean = false,
    opensTab: boolean = true): Promise<HostedTerminal> {
    if (!Object.isNull(params.folder) && !this.isAbsolute(params.folder))
      throw new ArgumentException(ProtocolResources.formatNotAbsolutePath(ProtocolResources.valueSubject), Resources.folderParameter);
    const missing: string | null = !Object.isNull(params.folder) && !(await this.fileSystem.isFolderAsync(params.folder)) ? params.folder : null;
    this.ensureRunning();
    const folder: string = Object.isNull(params.folder) || !Object.isNull(missing) ? this.homeFolder : params.folder;
    const terminal: HostedTerminal = await this.openTerminalAsync(params.shellId, folder, params.size, null, params.storedLimit,
      Object.isNull(missing) ? null : Resources.formatStartFolderNote(missing), params.isPanelTerminal, params.owner, client, randomUUID(), null, startsAtFit,
      opensTab);
    if (!Object.isNull(missing))
      this.log.write(Resources.formatStartFolderMissing(terminal.session.sessionId, missing, this.homeFolder));
    return terminal;
  }

  private async restoreAsync(params: TerminalRestoreParams, client: RequestClient): Promise<void> {
    if (!client.isApp)
      return;
    if (this.appCloses.size > 0) {
      await Promise.allSettled(this.appCloses);
      if (!this.audience.isApp(client.connection))
        return;
    }
    this.restoring ??= this.restoreSavedAsync(params, client);
    await this.restoring;
  }

  private async restoreSavedAsync(params: TerminalRestoreParams, client: RequestClient): Promise<void> {
    await this.sweeping;
    let saved: readonly SavedTerminal[];
    try {
      saved = this.saved.list();
    }
    catch (error: unknown) {
      this.log.write(Resources.formatSavedTerminalsUnreadable(FailureText.read(error)));
      return;
    }
    const panel: SavedTerminal | undefined = saved.findLast(t => t.isPanelTerminal);
    const restoring: SavedTerminal[] = [];
    for (const terminal of saved) {
      if (this.sessions.has(terminal.sessionId))
        continue;
      if (!Object.isNull(terminal.windowKey) && this.windowKeys?.has(terminal.windowKey) === false)
        this.forgetSaved(terminal.sessionId);
      else if (terminal.isPanelTerminal &&
        (terminal !== panel ||
          this.panelOpenings.has(client.connection) ||
          this.terminals.some(t => t.isPanelTerminal && t.connection === client.connection)))
        this.forgetSaved(terminal.sessionId);
      else
        restoring.push(terminal);
    }
    this.outputs?.keepOnly([...restoring, ...this.saved.list()].map(t => t.sessionId));
    await this.letGoStrayLastingAsync(restoring);
    await Promise.all(restoring.map(t => this.restoreOrForgetAsync(t, params, client)));
    for (const terminal of restoring) {
      const hosted: HostedTerminal | undefined = this.sessions.get(terminal.sessionId);
      if (!Object.isUndefined(hosted)) {
        this.sessions.delete(terminal.sessionId);
        this.sessions.set(terminal.sessionId, hosted);
      }
    }
  }

  private async restoreOrForgetAsync(saved: SavedTerminal, params: TerminalRestoreParams, client: RequestClient): Promise<void> {
    try {
      await this.restoreTerminalAsync(saved, params, client);
    }
    catch (error: unknown) {
      this.ensureRunning();
      this.forgetSaved(saved.sessionId);
      this.log.write(Resources.formatRestoreFailed(saved.sessionId, FailureText.read(error)));
      if (!Object.isNull(saved.nonce))
        await this.forgetLastingAsync(saved.sessionId);
    }
  }

  private async restoreTerminalAsync(saved: SavedTerminal, params: TerminalRestoreParams, client: RequestClient): Promise<void> {
    const hasShell: boolean = !Object.isUndefined(await this.locator.findAsync(saved.shellId));
    const attached: AttachedPty | null = hasShell ? await this.attachKeptAsync(saved) : null;
    if (!Object.isNull(attached)) {
      const folder: string = this.isAbsolute(saved.folder) && await this.fileSystem.isFolderAsync(saved.folder) ? saved.folder : this.homeFolder;
      this.ensureRunning();
      const terminal: HostedTerminal = await this.openTerminalAsync(saved.shellId, folder, attached.size ?? params.size, null, params.storedLimit,
        attached.isTruncated ? Resources.replayCutShortNote : null, saved.isPanelTerminal, saved.owner, client, saved.sessionId, null, false, saved.opensTab, saved, new StartedShell(attached.process, saved.nonce, false, null, null, attached.replayLength,
          ClearMark.find(saved.cleared, attached.replay, attached.isTruncated)));
      this.nameRestored(terminal, saved.name);
      return;
    }
    const fallback: string | null = !Object.isNull(params.shellId) && !Object.isUndefined(await this.locator.findAsync(params.shellId)) ? params.shellId : null;
    const place: string | null = saved.isFolderReported ? await this.promptFolders.readLocalOrNullAsync(saved.folder) : saved.folder;
    const hasFolder: boolean = !Object.isNull(place) && this.isAbsolute(place) && await this.fileSystem.isFolderAsync(place);
    this.ensureRunning();
    const note: string | null = hasShell
      ? hasFolder ? null : TerminalHost.toFolderNote(saved.folder, !Object.isNull(place))
      : hasFolder ? Resources.formatRestoredShellNote(saved.shellId) : TerminalHost.toShellAndFolderNote(saved, !Object.isNull(place));
    const terminal: HostedTerminal = await this.openTerminalAsync(hasShell ? saved.shellId : fallback, hasFolder ? saved.folder : this.homeFolder,
      params.size, null, params.storedLimit, note, saved.isPanelTerminal, saved.owner, client, saved.sessionId, null, false, saved.opensTab, saved);
    this.nameRestored(terminal, saved.name);
    if (!hasShell)
      this.log.write(Resources.formatRestoredShellMissing(saved.sessionId, saved.shellId));
    if (!hasFolder)
      this.log.write(Object.isNull(place)
        ? Resources.formatStartFolderNotLocal(saved.sessionId, saved.folder, this.homeFolder)
        : Resources.formatStartFolderMissing(saved.sessionId, saved.folder, this.homeFolder));
  }

  private static toFolderNote(folder: string, isLocal: boolean): string {
    return isLocal ? Resources.formatStartFolderNote(folder) : Resources.formatStartFolderNotLocalNote(folder);
  }

  private static toShellAndFolderNote(saved: SavedTerminal, isLocal: boolean): string {
    return isLocal
      ? Resources.formatRestoredShellAndFolderNote(saved.shellId, saved.folder)
      : Resources.formatRestoredShellAndFolderNotLocalNote(saved.shellId, saved.folder);
  }

  private static toOldTextNote(header: KeptHeader, kind: TerminalShellKind): string {
    const time: string = new Date(header.savedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const command: string = Object.isNull(header.running) ? "The running command" : `"${header.running}"`;
    return [
      header.isClosed ? `Closed ${time}.` : `The app ended without closing. Last text from ${time}.`,
      ...header.isRunning ? [`${command} was stopped.`] : [],
      ...kind === TerminalShellKind.Ssh ? [] : ["This is a new shell."]
    ].join(" ");
  }

  /** Empties a terminal down to its last line, also what is kept of it for the next start. */
  public clear(sessionId: string, client: RequestClient): void {
    this.saved.keepCleared(sessionId, this.find(sessionId, client).clear());
  }

  private forgetSaved(sessionId: string): void {
    this.saved.forget(sessionId);
    this.outputs?.remove(sessionId);
  }

  private keepFolder(terminal: HostedTerminal, cwd: string): void {
    const isReported: boolean = terminal.shell.kind === TerminalShellKind.CommandPrompt;
    const isStartFolder: boolean = isReported && !terminal.hasMoved && CommandPromptFolders.isSame(cwd, terminal.folder);
    if (isStartFolder)
      return;
    terminal.hasMoved = true;
    this.saved.moveTo(terminal.session.sessionId, cwd, isReported);
  }

  private nameRestored(terminal: HostedTerminal, name: string | null): void {
    terminal.name = !Object.isNull(name) && name.trim() !== String.empty && name.length <= ProtocolResources.maximumTitleLength ? name : null;
  }

  private async attachKeptAsync(saved: SavedTerminal): Promise<AttachedPty | null> {
    if (Object.isNull(saved.nonce) || !this.keepsShells())
      return null;
    try {
      return await this.spawner.attachAsync(saved.sessionId);
    }
    catch (error: unknown) {
      this.log.write(Resources.formatAttachFailed(saved.sessionId, FailureText.read(error)));
      return null;
    }
  }

  private letGoLasting(terminal: HostedTerminal): void {
    if (!terminal.hasLastingShell)
      return;
    terminal.hasLastingShell = false;
    terminal.keptCommands = [];
    this.saved.keepNonce(terminal.session.sessionId, null);
    this.saved.keepCommands(terminal.session.sessionId, []);
  }

  private adoptReplayed(terminal: HostedTerminal, offsets: readonly number[]): void {
    const kept: readonly KeptCommand[] = terminal.keptCommands;
    terminal.keptCommands = [];
    this.saved.keepCommands(terminal.session.sessionId, []);
    for (const [index, command] of kept.entries()) {
      const offset: number | undefined = offsets[offsets.length - kept.length + index];
      if (Object.isUndefined(offset))
        continue;
      const was: TerminalCommandRecorded = command.recorded;
      const recorded: TerminalCommandRecorded = new TerminalCommandRecorded(terminal.session.sessionId, offset, was.entryId, was.isUndoable, was.reasons,
        was.changeCount, was.isUndone, was.command);
      if (Object.isNull(this.recorder))
        this.publishRecorded(recorded);
      else
        this.recorder.adopt(recorded, command.folder);
    }
  }

  private forgetLastingLater(sessionId: string): void {
    const forgetting: Promise<void> = this.forgetLastingAsync(sessionId);
    this.disposals.add(forgetting);
    void forgetting.then(() => this.disposals.delete(forgetting));
  }

  private async forgetLastingAsync(sessionId: string): Promise<void> {
    try {
      await this.spawner.forgetAsync(sessionId);
    }
    catch (error: unknown) {
      this.log.write(Resources.formatLastingForgetFailed(sessionId, FailureText.read(error)));
    }
  }

  private async letGoStrayLastingAsync(saved: readonly SavedTerminal[]): Promise<void> {
    const keepsShells: boolean = this.keepsShells();
    if (!keepsShells)
      for (const terminal of saved.filter(t => !Object.isNull(t.nonce)))
        this.saved.keepNonce(terminal.sessionId, null);
    let keys: readonly string[];
    try {
      keys = await this.spawner.listLastingKeysAsync();
    }
    catch (error: unknown) {
      this.log.write(Resources.formatLastingListFailed(FailureText.read(error)));
      return;
    }
    const named: ReadonlySet<string> = new Set<string>(keepsShells
      ? [...saved.filter(t => !Object.isNull(t.nonce)).map(t => t.sessionId), ...this.terminals.filter(t => t.isLasting).map(t => t.session.sessionId),
        ...this.startingLasting]
      : []);
    await Promise.all(keys.filter(t => !named.has(t)).map(t => this.forgetLastingAsync(t)));
  }

  private async letGoStrayAtStartAsync(): Promise<void> {
    let saved: readonly SavedTerminal[];
    try {
      saved = this.saved.list();
    }
    catch (error: unknown) {
      this.log.write(Resources.formatSavedTerminalsUnreadable(FailureText.read(error)));
      return;
    }
    await this.letGoStrayLastingAsync(saved);
  }

  private keepsShells(): boolean {
    return this.context.settings.read(Resources.keepShellsSetting) === true && this.context.settings.read(Resources.restoreTerminalsSetting) !== false;
  }

  private toVariableKey(name: string): string {
    return Object.isNull(this.windowsPty) ? name : name.toUpperCase();
  }

  private isAbsolute(folder: string): boolean {
    return Object.isNull(this.windowsPty) ? folder.startsWith(Resources.posixRoot) : Resources.windowsAbsolutePath.test(folder);
  }

  private async findInFolderAsync(wanted: string | null, isOwned: (terminal: HostedTerminal) => boolean): Promise<ReadonlySet<HostedTerminal> | null> {
    if (Object.isNull(wanted))
      return null;
    const matched: Map<HostedTerminal, string> = new Map<HostedTerminal, string>();
    await Promise.all(this.terminals.filter(isOwned).map(async t => {
      const known: TerminalFolderKey | null = await this.toTerminalFolderKeyAsync(t);
      if (!Object.isNull(known) && known.key === wanted)
        matched.set(t, known.folder);
    }));
    return new Set([...matched.keys()].filter(t => matched.get(t) === this.currentFolderOf(t)));
  }

  private async toRunFolderKeyAsync(folder: string): Promise<string> {
    const real: string | null | undefined = await this.readRealFolderAsync(folder);
    if (!Object.isNull(real) || await this.readBoundedAsync(() => this.fileSystem.isFolderAsync(folder)) !== false)
      return this.toFolderKey(real ?? folder);
    return this.toFolderKey(await this.readRealFolderAsync(this.homeFolder) ?? this.homeFolder);
  }

  private async toTerminalFolderKeyAsync(terminal: HostedTerminal): Promise<TerminalFolderKey | null> {
    const folder: string | null = this.currentFolderOf(terminal);
    if (Object.isNull(folder))
      return null;
    const known: TerminalFolderKey | undefined = this.folderKeys.get(terminal);
    if (!Object.isUndefined(known) && known.folder === folder)
      return known;
    const reading: Promise<string | null> = this.joinRealFolderRead(folder);
    void reading.then(real => {
      if (this.currentFolderOf(terminal) === folder)
        this.folderKeys.set(terminal, new TerminalFolderKey(folder, this.toFolderKey(real ?? folder)));
    }, () => undefined);
    const real: string | null | undefined = await this.readBoundedAsync(() => reading);
    return new TerminalFolderKey(folder, this.toFolderKey(real ?? folder));
  }

  private currentFolderOf(terminal: HostedTerminal): string | null {
    const cwd: string | null = terminal.shell.kind === TerminalShellKind.CommandPrompt ? null : terminal.session.cwd;
    if (Object.isNull(cwd))
      return terminal.folder;
    const local: string | null = this.completions.toLocalFolder(cwd, terminal.shell, this.readCompletionEnvironment(terminal));
    if (Object.isNull(local))
      return null;
    return this.isAbsolute(local) ? local : terminal.folder;
  }

  private readRealFolderAsync(folder: string): Promise<string | null | undefined> {
    return this.readBoundedAsync(() => this.joinRealFolderRead(folder));
  }

  private joinRealFolderRead(folder: string): Promise<string | null> {
    const running: Promise<string | null> | undefined = this.realFolderReads.get(folder);
    if (!Object.isUndefined(running))
      return running;
    const reading: Promise<string | null> = this.fileSystem.readRealPathOrNullAsync(folder).finally(() => this.realFolderReads.delete(folder));
    this.realFolderReads.set(folder, reading);
    return reading;
  }

  private async readBoundedAsync<T>(read: () => Promise<T>): Promise<T | undefined> {
    const late: PromiseWithResolvers<undefined> = Promise.withResolvers<undefined>();
    const timer: NodeJS.Timeout = setTimeout(() => late.resolve(undefined), Resources.runFolderReadMilliseconds);
    try {
      return await Promise.race([read().catch(() => undefined), late.promise]);
    }
    finally {
      clearTimeout(timer);
    }
  }

  private toFolderKey(folder: string): string {
    const trimmed: string = folder.replace(Resources.trailingFolderSeparators, String.empty);
    return Object.isNull(this.windowsPty) ? trimmed : trimmed.replaceAll(Resources.posixRoot, Resources.windowsSeparator).toLowerCase();
  }

  private async closeAsync(sessionId: string, client: RequestClient): Promise<void> {
    this.find(sessionId, client);
    await this.closeTerminalAsync(sessionId);
  }

  private rename(name: TerminalName, client: RequestClient): void {
    const terminal: HostedTerminal = this.findHosted(name.sessionId, client);
    terminal.name = name.name;
    this.saved.rename(name.sessionId, name.name);
    this.audience.publish(this.events.renamed, terminal, name.toJson());
  }

  private async completeAsync(params: TerminalCompleteParams, client: RequestClient): Promise<TerminalCompletion> {
    const terminal: HostedTerminal = this.findHosted(params.sessionId, client);
    const keys: string | undefined = params.asksShell && this.completions.followsCommand(terminal.shell, params.line, params.cursor)
      ? this.completions.adapterOf(terminal.shell)?.optionsKeys ?? undefined
      : undefined;
    const folder: string | null = terminal.shell.kind === TerminalShellKind.CommandPrompt
      ? await terminal.session.readCommandPromptFolderAsync()
      : terminal.session.cwd ?? terminal.folder;
    if (Object.isNull(folder))
      return new TerminalCompletion(params.cursor, []);
    const [completion, reply] = await Promise.all([
      this.completions.completeAsync(params.sessionId, terminal.shell, params.line, params.cursor, folder,
        this.readCompletionEnvironment(terminal), terminal.session.shellNames, terminal.session.shellBuiltins),
      Object.isUndefined(keys) ? Promise.resolve(ShellOptionsReply.none) : terminal.session.askOptionsAsync(keys)
    ]);
    if (reply.isTimedOut)
      return new TerminalCompletion(params.cursor, [], true, completion.isCutShort);
    return Object.isNull(reply.options)
      ? completion
      : this.completions.addOptions(completion, terminal.shell, params.line, params.cursor, reply.options);
  }

  private async findCommandsAsync(params: TerminalFindCommandsParams, client: RequestClient): Promise<TerminalMissingCommands> {
    const terminal: HostedTerminal = this.findHosted(params.sessionId, client);
    const shellNames: ReadonlySet<string> | null = terminal.session.isShellPathReset || terminal.session.isShellModulePathReset
      ? null
      : terminal.session.shellNames;
    const environment: Readonly<Record<string, string>> = this.readCompletionEnvironment(terminal);
    return this.completions.adapterOf(terminal.shell)?.looksUpMissing === true
      ? this.completions.findMissingPowerShellAsync(terminal.session.commands, terminal.shell.file, params.names, shellNames, environment)
      : this.completions.findMissingAsync(params.sessionId, terminal.session.commands, terminal.session.prompts, terminal.shell,
        terminal.session.cwd ?? terminal.folder, params.names, shellNames, environment);
  }

  private async describeAsync(params: TerminalDescribeParams, client: RequestClient): Promise<TerminalCommandDescriptions> {
    const terminal: HostedTerminal = this.findHosted(params.sessionId, client);
    const isWsl: boolean = terminal.shell.kind === TerminalShellKind.Wsl;
    return await this.describer.describeAsync(terminal.shell.kind, isWsl ? terminal.shell.id : terminal.shell.file, params.names,
      this.readCompletionEnvironment(terminal), isWsl ? this.completions.adapterOf(terminal.shell) : null);
  }

  private readCompletionEnvironment(terminal: HostedTerminal): Readonly<Record<string, string>> {
    const replaced: Record<string, string> = {};
    if (!Object.isNull(terminal.session.shellPath))
      replaced[Resources.pathVariable] = terminal.session.shellPath;
    if (!Object.isNull(terminal.session.shellModulePath))
      replaced[Resources.modulePathVariable] = terminal.session.shellModulePath;
    const temporaryFolder: string | null = terminal.session.shellTemporaryFolder ?? terminal.startTemporaryFolder;
    if (!Object.isNull(temporaryFolder))
      replaced[Resources.temporaryFolderVariable] = temporaryFolder;
    if (!Object.isNull(terminal.session.shellHome))
      replaced[Resources.homeVariable] = terminal.session.shellHome;
    const keys: ReadonlySet<string> = new Set(Object.keys(replaced).map(t => this.toVariableKey(t)));
    return this.withVariables(TerminalHost.toTerminalEnvironment(this.environment.read()), {
      ...Object.fromEntries(Object.entries(terminal.environment ?? {}).filter(([t]) => !keys.has(this.toVariableKey(t)))),
      ...replaced
    });
  }

  private async restartAsync(params: TerminalRestartParams, client: RequestClient): Promise<void> {
    const sessionId: string = params.sessionId;
    const terminal: HostedTerminal = this.findHosted(sessionId, client);
    if (!Object.isNull(terminal.ownerSessionId))
      throw new AgentTerminalRestartException(sessionId);
    terminal.elevation = null;
    await this.queueRestartAsync(sessionId, terminal, params.size, terminal.folder, false);
  }

  private async elevateAsync(params: TerminalRestartParams, client: RequestClient): Promise<void> {
    const sessionId: string = params.sessionId;
    const terminal: HostedTerminal = this.findHosted(sessionId, client);
    if (!Object.isNull(terminal.ownerSessionId) || !Object.isNull(this.windowsPty) || !Resources.elevatedShellKinds.includes(terminal.shell.kind))
      throw new ElevationRefusedException(sessionId);
    if (terminal.session.isElevated)
      return;
    if (!Object.isNull(terminal.session.commands.runningCommand)) {
      if (Object.isNull(terminal.elevation))
        terminal.session.writeNote(Resources.elevationWaitsNote);
      terminal.elevation = params.size;
      return;
    }
    terminal.elevation = null;
    await this.queueRestartAsync(sessionId, terminal, params.size, terminal.session.cwd ?? terminal.folder, true);
  }

  private elevateWaiting(terminal: HostedTerminal): void {
    const size: TerminalSize | null = terminal.elevation;
    if (Object.isNull(size))
      return;
    terminal.elevation = null;
    const sessionId: string = terminal.session.sessionId;
    void this.queueRestartAsync(sessionId, terminal, size, terminal.session.cwd ?? terminal.folder, true)
      .catch((error: unknown) => this.log.write(Resources.formatElevationNotStarted(sessionId, FailureText.read(error))));
  }

  private fallsBack(terminal: HostedTerminal, exited: TerminalExited): boolean {
    const start: ElevatedStart | null = terminal.elevatedStart;
    if (!terminal.session.isElevated || terminal.session.hasPrompted || Object.isNull(start))
      return false;
    const sessionId: string = terminal.session.sessionId;
    const output: string = terminal.session.text.readRange(start.offset, terminal.session.text.endOffset);
    const reason: string = Resources.elevationFailures.find(([pattern]) => pattern.test(output))?.[1] ?? Resources.formatSudoEnded(exited.exit.exitCode);
    void this.queueRestartAsync(sessionId, terminal, start.size, start.folder, false)
      .then(() => terminal.session.writeNote(Resources.formatElevationFailed(reason, terminal.shell.name)))
      .catch((error: unknown) => this.log.write(Resources.formatElevationNotStarted(sessionId, FailureText.read(error))));
    return true;
  }

  private async queueRestartAsync(sessionId: string, terminal: HostedTerminal, size: TerminalSize, folder: string, isElevated: boolean): Promise<void> {
    const restart: Promise<void> = terminal.restarts.then(() => this.restartNowAsync(sessionId, terminal, size, folder, isElevated));
    terminal.restarts = restart.then(() => undefined, () => undefined);
    await restart;
  }

  private async restartNowAsync(sessionId: string, terminal: HostedTerminal, size: TerminalSize, folder: string, isElevated: boolean): Promise<void> {
    if (this.sessions.get(sessionId) !== terminal)
      throw new SessionNotFoundException(sessionId);
    terminal.cancelCommand();
    this.endLaunchCommand(terminal, null);
    this.endRun(terminal, TerminalRunEndedBy.TerminalEnded, null);
    terminal.isRestarting = true;
    terminal.waitingConnection = null;
    try {
      const session: TerminalSession = terminal.session;
      if (!session.hasExited && !await session.endAsync())
        this.log.write(Resources.formatShellNotEnded(sessionId, session.pid, session.isEndForced));
      const lastingKey: string | null = terminal.isLasting && !isElevated ? sessionId : null;
      const started: StartedShell = await this.startShellAsync(terminal.shell, folder, size, null, terminal.environment ?? {}, null, isElevated, lastingKey);
      if (this.sessions.get(sessionId) !== terminal) {
        if (!await started.process.endAsync())
          this.log.write(Resources.formatLateShellNotEnded(started.process.pid, started.process.isEndForced));
        throw new SessionNotFoundException(sessionId);
      }
      session.restart(started.process, started.nonce, size, isElevated);
      this.saved.keepCleared(sessionId, null);
      terminal.hasLastingShell = !Object.isNull(lastingKey);
      if (terminal.isLasting)
        this.saved.keepNonce(sessionId, terminal.hasLastingShell ? started.nonce : null);
      terminal.elevatedStart = isElevated ? new ElevatedStart(folder, size, session.text.endOffset) : null;
      this.recorder?.elevate(sessionId, isElevated);
      this.watchForeground(terminal);
      terminal.startTemporaryFolder = started.temporaryFolder;
      terminal.clearRuns();
      terminal.heldExit = null;
    }
    finally {
      terminal.isRestarting = false;
      this.sendHeldExit(sessionId, terminal);
    }
    this.audience.publish(this.events.restarted, terminal, new TerminalReference(sessionId).toJson());
  }

  private sendHeldExit(sessionId: string, terminal: HostedTerminal): void {
    const exited: TerminalExited | null = terminal.heldExit;
    terminal.heldExit = null;
    if (Object.isNull(exited) || this.sessions.get(sessionId) !== terminal)
      return;
    this.audience.publish(this.events.exited, terminal, exited.toJson());
    this.forgetOldestExited();
  }

  private forgetOldestExited(): void {
    const exited: readonly HostedTerminal[] = this.terminals.filter(t => t.session.hasExited && !t.isRestarting);
    for (const terminal of exited.slice(0, Math.max(exited.length - Resources.maximumExitedSessions, 0))) {
      this.sessions.delete(terminal.session.sessionId);
      this.forgetSaved(terminal.session.sessionId);
      const disposal: Promise<void> = this.disposeAsync(terminal.session);
      this.disposals.add(disposal);
      void disposal.then(() => this.disposals.delete(disposal), (error: unknown) => {
        this.disposals.delete(disposal);
        this.log.write(Resources.formatEndedTerminalDisposalFailed(terminal.session.sessionId, FailureText.read(error)));
      });
    }
  }

  public async readCommandOutputAsync(sessionId: string, commandId: number, start: number, client: RequestClient): Promise<JsonValue> {
    return { ...await this.find(sessionId, client).readCommandOutputAsync(commandId, start) };
  }

  /** The folder the shell is in now, or null when it's on another computer. */
  public readCurrentFolder(sessionId: string, client: RequestClient): string | null {
    this.find(sessionId, client);
    const terminal: HostedTerminal | undefined = this.sessions.get(sessionId);
    return Object.isUndefined(terminal) || terminal.shell.kind === TerminalShellKind.Ssh ? null : this.currentFolderOf(terminal);
  }

  public findCommandAsync(sessionId: string, commandId: number | null, line: number, isUp: boolean, client: RequestClient): Promise<{ commandId: number; line: number } | null> {
    return this.find(sessionId, client).findCommandAsync(commandId, line, isUp);
  }

  private readLinesAsync(params: TerminalLinesParams, client: RequestClient): Promise<TerminalLinePage> {
    return this.find(params.sessionId, client).readLinesAsync(params.start, params.limit);
  }

  private addCommand(shellId: string, command: string): void {
    if (!this.isSuggesting())
      return;
    this.commandHistory.add(shellId, command);
    for (const terminal of this.sessions.values())
      if (terminal.shell.id === shellId && Object.isNull(terminal.ownerSessionId))
        this.audience.publish(this.events.commandAdded, terminal, new TerminalCommandAdded(terminal.session.sessionId, command).toJson());
  }

  private async attachAsync(reference: TerminalPaneReference, client: RequestClient): Promise<TerminalAttachment> {
    const terminal: HostedTerminal = this.findHosted(reference.sessionId, client);
    terminal.paneClients.set(reference.paneId, client);
    const attachment: TerminalAttachment = await terminal.session.attachAsync(reference.paneId, Object.isNull(terminal.ownerSessionId) && this.isSuggesting()
      ? this.commandHistory.list(terminal.shell.id)
      : []);
    if (!terminal.paneClients.has(reference.paneId))
      terminal.session.detach(reference.paneId);
    return attachment;
  }

  private isSuggesting(): boolean {
    return this.integration.isSuggesting();
  }

  /** Types what the person typed, and gives out what the terminals picked with this one may get of it. `receivers` numbers those picked now. */
  public async inputSharedAsync(sessionId: string, data: string, receivers: number, client: RequestClient): Promise<EnteredInput> {
    const terminal: HostedTerminal = this.findHosted(sessionId, client);
    if (!Object.isNull(terminal.waitingConnection)) {
      this.input(new TerminalInputParams(sessionId, data), client);
      return { line: null, held: HeldReason.NotConnected };
    }
    this.followInput(terminal, data);
    return terminal.session.writeSharedAsync(data, receivers, () => this.readStateAsync(sessionId, client));
  }

  /**
   * Enters a line that was typed into another terminal, and tells whether it did: not where something typed stands already, which its Enter would end, nor where
   * hidden input is asked for, nor a text of several lines where each of them would run by itself.
   */
  public async enterLineAsync(sessionId: string, text: string, end: string, until: number, client: RequestClient): Promise<boolean> {
    const session: TerminalSession | undefined = this.reachable(sessionId, client)?.session;
    if (Object.isUndefined(session) || await this.readStateAsync(sessionId, client) !== InputState.Open)
      return false;
    const isPaste: boolean = text.includes(Resources.enterKey);
    if (isPaste && !await session.isBracketedPasteAsync())
      return false;
    // Read anew, since something may have come in the meantime.
    const terminal: HostedTerminal | null = this.reachable(sessionId, client);
    // After that time the person was told that the line didn't come.
    if (Date.now() > until || terminal?.session !== session || session.hasExited || session.looksHidden || session.isLineBegun && end !== Resources.interruptKey)
      return false;
    const data: string = (isPaste ? `${Resources.pasteStart}${text}${Resources.pasteEnd}` : text) + end;
    this.followInput(terminal, data);
    session.write(data, true, true);
    return true;
  }

  private async readStateAsync(sessionId: string, client: RequestClient): Promise<InputState> {
    return (await this.readInputStatesAsync([sessionId], client))[0]?.state ?? InputState.Unknown;
  }

  private input(params: TerminalInputParams, client: RequestClient): void {
    const terminal: HostedTerminal = this.findHosted(params.sessionId, client);
    if (!Object.isNull(terminal.waitingConnection)) {
      if (params.data === Resources.enterKey)
        this.connect(terminal, terminal.waitingConnection);
      return;
    }
    const isReply: boolean = Resources.terminalReplies.test(params.data);
    if (isReply)
      terminal.recordInput(true, params.data);
    else
      this.followInput(terminal, params.data);
    terminal.session.write(params.data, !isReply, !isReply);
  }

  private followInput(terminal: HostedTerminal, data: string): void {
    terminal.recordInput(false, data);
    terminal.keyCount++;
    terminal.hasPersonInput = true;
  }

  private connect(terminal: HostedTerminal, connection: DeferredPtyProcess): void {
    terminal.waitingConnection = null;
    terminal.session.use();
    connection.start();
  }

  private async writeAsync(params: TerminalWriteParams, client: RequestClient): Promise<void> {
    const terminal: HostedTerminal = this.findHosted(params.sessionId, client);
    // Only the person's own Enter connects, and there's nothing yet that could take the text.
    if (!Object.isNull(terminal.waitingConnection))
      return;
    const session: TerminalSession = terminal.session;
    const text: string = params.text.replace(Resources.pasteMarkers, String.empty).replace(Resources.pasteLineBreaks, Resources.enterKey);
    const isBracketed: boolean = text.length > 0 && !session.hasExited && await session.isBracketedPasteAsync();
    if (session.hasExited || this.sessions.get(params.sessionId) !== terminal)
      throw new SessionNotFoundException(params.sessionId);
    const written: string = `${isBracketed ? `${Resources.pasteStart}${text}${Resources.pasteEnd}` : text}${params.isEnter ? Resources.enterKey : String.empty}`;
    if (written.length === 0)
      return;
    terminal.hasPersonInput = true;
    terminal.recordInput(false, written, true);
    session.write(written);
  }

  private async changeFolderAsync(params: TerminalChangeFolderParams, client: RequestClient): Promise<TerminalFolderChanged> {
    const terminal: HostedTerminal = this.findHosted(params.sessionId, client);
    const session: TerminalSession = terminal.session;
    if (!Object.isNull(session.commandPromptFolder))
      return this.moveCommandPromptAsync(params.folder, terminal, session.commandPromptFolder);
    const line: string | null = FolderChangeLine.format(terminal.shell.kind, params.folder);
    if (Object.isNull(line) || !session.hasIntegration)
      return new TerminalFolderChanged(null, false);
    this.requireAbsolute(params.folder);
    if (!await this.fileSystem.isFolderAsync(params.folder))
      return new TerminalFolderChanged(null, true);
    if (!Object.isNull(terminal.pendingCommand) || !Object.isNull(session.commands.runningCommand))
      return new TerminalFolderChanged(null, true, TerminalRunOutcome.Busy);
    const folderKeys: string | null = session.commands.hasFolderBinding ? this.completions.adapterOf(terminal.shell)?.folderKeys ?? null : null;
    const before: string | null = session.cwd;
    terminal.hasPersonInput = true;
    const outcome: TerminalRunOutcome = await this.typeCommandAsync(terminal, Object.isNull(folderKeys) ? line : params.folder, false, false,
      () => TerminalHost.readMoveRefusal(terminal), folderKeys);
    if (outcome === TerminalRunOutcome.NoShell)
      return new TerminalFolderChanged(null, false);
    if (outcome === TerminalRunOutcome.Busy || outcome === TerminalRunOutcome.Input)
      return new TerminalFolderChanged(null, true, outcome);
    if (outcome !== TerminalRunOutcome.Typed)
      throw new SessionNotFoundException(params.sessionId);
    const typedAt: number = session.text.endOffset;
    const prompts: number = session.prompts;
    const isMoved = (): boolean => Object.isNull(folderKeys)
      ? (session.commands.promptEndOffset ?? typedAt) > typedAt
      : session.prompts > prompts && !Object.isNull(session.commands.promptEndOffset);
    await session.changes.waitUntilAsync(() => session.hasExited || this.sessions.get(params.sessionId) !== terminal || isMoved(),
      Resources.folderChangeWaitMilliseconds, new AbortController().signal);
    if (session.hasExited || this.sessions.get(params.sessionId) !== terminal)
      throw new SessionNotFoundException(params.sessionId);
    const isChanged: boolean = Object.isNull(folderKeys)
      ? session.commands.lastCommand?.exitCode === 0
      : session.cwd !== before ||
        session.cwd === params.folder;
    return new TerminalFolderChanged(isMoved() && isChanged ? session.cwd : null, true);
  }

  private async moveCommandPromptAsync(asked: string, terminal: HostedTerminal, prompt: CommandPromptFolder): Promise<TerminalFolderChanged> {
    const session: TerminalSession = terminal.session;
    this.requireAbsolute(asked);
    if (!Resources.defaultCommandPrompt.test(this.readPromptVariable(terminal)))
      return new TerminalFolderChanged(null, false);
    const folder: string | null = await this.promptFolders.findOrNullAsync(asked);
    if (Object.isNull(folder))
      return new TerminalFolderChanged(null, true);
    if (!Object.isNull(terminal.pendingCommand))
      return new TerminalFolderChanged(null, true, TerminalRunOutcome.Busy);
    const isEnded = (): boolean => session.hasExited || this.sessions.get(session.sessionId) !== terminal;
    const outcome: TerminalRunOutcome = await prompt.typeLineAsync(
      async () => terminal.shell.args.length === 0 && !await this.promptFolders.hasAutoRunAsync(), isEnded, () => {
        const line: string = Resources.formatCommandPromptMove(folder);
        terminal.hasPersonInput = true;
        terminal.recordInput(false, line, true);
        session.write(line);
      });
    if (outcome === TerminalRunOutcome.NoShell)
      return new TerminalFolderChanged(null, false);
    if (outcome === TerminalRunOutcome.Busy || outcome === TerminalRunOutcome.Input)
      return new TerminalFolderChanged(null, true, outcome);
    const reached: string | null = outcome === TerminalRunOutcome.Typed ? await prompt.waitForFolderAsync(isEnded) : null;
    if (outcome === TerminalRunOutcome.Ended || isEnded())
      throw new SessionNotFoundException(session.sessionId);
    return new TerminalFolderChanged(!Object.isNull(reached) && CommandPromptFolders.isSame(reached, folder) ? reached : null, true);
  }

  private readPromptVariable(terminal: HostedTerminal): string {
    return Object.entries(this.readCompletionEnvironment(terminal)).find(([t]) => t.toUpperCase() === Resources.promptVariable)?.[1] ?? String.empty;
  }

  private requireAbsolute(folder: string): void {
    if (!this.isAbsolute(folder))
      throw new ArgumentException(ProtocolResources.formatNotAbsolutePath(ProtocolResources.valueSubject), Resources.folderParameter);
  }

  private static readMoveRefusal(terminal: HostedTerminal): TerminalRunOutcome | null {
    const commands: CommandTracker = terminal.session.commands;
    if (!commands.hasMarks)
      return TerminalRunOutcome.NoShell;
    if (Object.isNull(commands.promptEndOffset))
      return TerminalRunOutcome.Busy;
    return terminal.hasUnreadInput || terminal.session.readPromptLine() !== String.empty ? TerminalRunOutcome.Input : null;
  }

  private resize(params: TerminalResizeParams, client: RequestClient): void {
    const terminal: HostedTerminal = this.findHosted(params.sessionId, client);
    terminal.session.resize(params.size);
    terminal.deferredShell?.start();
    terminal.isSized = true;
    terminal.session.changes.notify();
  }

  private acknowledge(params: TerminalAckParams, client: RequestClient): void {
    this.reachable(params.sessionId, client)?.session.acknowledge(params.paneId, params.offset);
  }

  private setVisible(params: TerminalVisibilityParams, client: RequestClient): void {
    this.find(params.sessionId, client).setVisible(params.paneId, params.isVisible);
  }

  private detach(reference: TerminalPaneReference, client: RequestClient): void {
    const terminal: HostedTerminal | null = this.reachable(reference.sessionId, client);
    terminal?.paneClients.delete(reference.paneId);
    terminal?.session.detach(reference.paneId);
    if (!Object.isNull(terminal) && !terminal.isSized)
      this.startShell(terminal);
  }

  private detachLeftPanes(isLeft: (client: RequestClient) => boolean): void {
    for (const terminal of this.terminals) {
      const left: readonly string[] = [...terminal.paneClients].filter(([, t]) => isLeft(t)).map(([t]) => t);
      for (const paneId of left) {
        terminal.paneClients.delete(paneId);
        terminal.session.detach(paneId);
      }
      if (left.length > 0 && !terminal.isSized)
        this.startShell(terminal);
    }
  }

  private startUnshownShells(): void {
    for (const terminal of this.terminals)
      this.startIfUnshown(terminal);
  }

  private startIfUnshown(terminal: HostedTerminal): void {
    if (terminal.isSized)
      return;
    const fitWindow: RequestClient | null = terminal.fitWindow;
    if (Object.isNull(fitWindow) ? !terminal.opensTab || !this.audience.shows(terminal) : !this.audience.isOpen(fitWindow) || this.audience.isHidden(fitWindow))
      this.startShell(terminal);
  }

  private startShell(terminal: HostedTerminal): void {
    if (Object.isNull(terminal.deferredShell) || terminal.deferredShell.hasStarted)
      return;
    terminal.deferredShell.start();
    terminal.session.changes.notify();
  }

  private find(sessionId: string, client: RequestClient): TerminalSession {
    return this.findHosted(sessionId, client).session;
  }

  private findHosted(sessionId: string, client: RequestClient): HostedTerminal {
    const terminal: HostedTerminal | null = this.reachable(sessionId, client);
    if (Object.isNull(terminal))
      throw new SessionNotFoundException(sessionId);
    return terminal;
  }

  private reachable(sessionId: string, client: RequestClient): HostedTerminal | null {
    const terminal: HostedTerminal | undefined = this.sessions.get(sessionId);
    return Object.isUndefined(terminal) || !terminal.isReachedBy(client.connection, client.isApp) ? null : terminal;
  }

  private async endAsync(session: TerminalSession): Promise<void> {
    await this.stopAsync(session);
    await this.disposeAsync(session);
  }

  private async stopAsync(session: TerminalSession): Promise<boolean> {
    const hasEnded: boolean = await session.endAsync();
    if (!hasEnded)
      this.log.write(Resources.formatShellNotEnded(session.sessionId, session.pid, session.isEndForced));
    return hasEnded;
  }

  private async disposeAsync(session: TerminalSession): Promise<void> {
    this.recorder?.forget(session.sessionId);
    this.stopForegroundWatch(session.sessionId);
    this.endCommandWork(session.sessionId);
    for (const failure of await session.disposeAsync())
      this.log.write(Resources.formatStoredLinesRemovalFailed(session.sessionId, FailureText.read(failure)));
  }

  private async readShellsAsync(): Promise<JsonValue> {
    return new TerminalShells((await this.locator.locateAsync()).map(t => t.toTerminalShell())).toJson();
  }

  private async publishShellsAsync(): Promise<void> {
    this.events.shellsChanged.publish(await this.readShellsAsync());
  }

  private publishRecorded(recorded: TerminalCommandRecorded): void {
    const terminal: HostedTerminal | undefined = this.sessions.get(recorded.sessionId);
    if (Object.isUndefined(terminal))
      return;
    terminal.session.record(recorded);
    if (terminal.hasLastingShell && recorded.offset > terminal.lastRestored) {
      terminal.keptCommands = KeptCommand.keep(terminal.keptCommands, new KeptCommand(recorded, this.recorder?.folderOf(recorded.entryId) ?? null));
      this.saved.keepCommands(recorded.sessionId, terminal.keptCommands);
    }
    this.audience.publish(this.events.commandRecorded, terminal, recorded.toJson());
  }

  private beginCommandWork(terminal: HostedTerminal, command: string | null): void {
    this.beginWork(terminal.session.sessionId, Resources.formatRunningCommand(command, terminal.name ?? terminal.shell.name));
  }

  private beginWork(sessionId: string, description: string): void {
    const previous: WorkItem | undefined = this.commandWork.get(sessionId);
    this.commandWork.set(sessionId, this.context.beginWork(description, Resources.commandKind));
    previous?.[Symbol.dispose]();
  }

  private endCommandWork(sessionId: string): void {
    const item: WorkItem | undefined = this.commandWork.get(sessionId);
    this.commandWork.delete(sessionId);
    this.foregroundWork.delete(sessionId);
    item?.[Symbol.dispose]();
  }

  private watchForeground(terminal: HostedTerminal): void {
    const sessionId: string = terminal.session.sessionId;
    if (this.foregroundWatches.has(sessionId))
      return;
    const startedAt: number = Date.now();
    const schedule = (): void => {
      const timer: NodeJS.Timeout = setTimeout(() => void this.readForegroundWorkAsync(terminal, startedAt).then(t => {
        if (this.foregroundWatches.get(sessionId) !== timer)
          return;
        if (t)
          schedule();
        else
          this.stopForegroundWatch(sessionId);
      }), Resources.foregroundWorkPollMilliseconds);
      this.foregroundWatches.set(sessionId, timer);
    };
    schedule();
  }

  private stopForegroundWatch(sessionId: string): void {
    clearTimeout(this.foregroundWatches.get(sessionId));
    this.foregroundWatches.delete(sessionId);
  }

  private async readForegroundWorkAsync(terminal: HostedTerminal, startedAt: number): Promise<boolean> {
    const session: TerminalSession = terminal.session;
    if (session.hasExited || session.commands.hasMarks)
      return false;
    if (session.hasIntegration && Date.now() - startedAt < Resources.integrationWaitMilliseconds)
      return true;
    let foreground: ForegroundProcess | null;
    try {
      foreground = await session.readForegroundProcessAsync();
    }
    catch (error: unknown) {
      this.log.write(Resources.formatForegroundUnread(session.sessionId, FailureText.read(error)));
      return true;
    }
    if (!this.foregroundWatches.has(session.sessionId))
      return false;
    if (Object.isNull(foreground) || foreground.group === session.pid || foreground.isTerminalProgram) {
      this.endCommandWork(session.sessionId);
      return true;
    }
    const description: string = Resources.formatRunningCommand(foreground.commandLine ?? foreground.program,
      terminal.name ?? (session.title === String.empty || !Object.isNull(this.windowsPty) ? terminal.shell.name : session.title));
    if (this.foregroundWork.get(session.sessionId) !== description) {
      this.beginWork(session.sessionId, description);
      this.foregroundWork.set(session.sessionId, description);
    }
    return true;
  }

  private ensureRunning(): void {
    if (this.hasEnded)
      throw new HostEndedException();
  }

  private async spawnFromAsync(base: Readonly<Record<string, string>>, file: string, args: readonly string[] | string, folder: string,
    size: TerminalSize, environment: Readonly<Record<string, string>>, inheritCursor: boolean, lastingKey: string | null = null): Promise<IPtyProcess> {
    const process: IPtyProcess = await this.spawner.spawnAsync(file, args, folder, size.columns, size.rows, this.withVariables(base, environment), inheritCursor,
      lastingKey);
    if (this.hasEnded) {
      if (!await process.endAsync())
        this.log.write(Resources.formatLateShellNotEnded(process.pid, process.isEndForced));
      throw new HostEndedException();
    }
    return process;
  }

  private async startShellAsync(shell: Shell, folder: string, size: TerminalSize, note: string | null,
    variables: Readonly<Record<string, string>>, deferredSessionId: string | null = null, isElevated: boolean = false,
    lastingKey: string | null = null): Promise<StartedShell> {
    const environment: Readonly<Record<string, string>> = this.withVariables(await this.readEnvironmentAsync(), variables);
    const printedNote: string | null = Object.isNull(note) || Object.isNull(this.windowsPty)
      ? null
      : note.split(Resources.lineBreaks).map(t => TerminalSession.toNote(t)).join(String.empty);
    const completed: Shell = await this.locator.completeAsync(shell);
    const launch: ShellLaunch = await this.integration.prepareAsync(this.inFolder(completed, folder), randomUUID().replaceAll(Resources.terminalHostUuidSeparator, String.empty), environment, printedNote);
    const inheritsCursor: boolean = !Object.isNull(note) && !launch.printsNote;
    let process: IPtyProcess;
    let deferred: DeferredPtyProcess | null = null;
    try {
      this.ensureRunning();
      if (Object.isNull(deferredSessionId))
        process = isElevated
          ? await this.spawnFromAsync(environment, Resources.sudoProgram, TerminalHost.sudoArgumentsOf(launch), folder, size, launch.environment, inheritsCursor)
          : await this.spawnFromAsync(environment, launch.file, launch.args, folder, size, launch.environment, inheritsCursor, lastingKey);
      else {
        deferred = new DeferredPtyProcess(async (columns, rows) => {
          try {
            return await this.spawnFromAsync(environment, launch.file, launch.args, folder, new TerminalSize(columns, rows), launch.environment, inheritsCursor, null);
          }
          catch (error: unknown) {
            this.log.write(Resources.formatDeferredShellNotStarted(deferredSessionId, FailureText.read(error)));
            throw error;
          }
        }, size.columns, size.rows);
        process = deferred;
      }
    }
    catch (error: unknown) {
      await this.integration.removeNonceFileAsync(launch.nonceFile);
      throw error;
    }
    this.integration.watch(process, launch);
    const temporaryKey: string = this.toVariableKey(Resources.temporaryFolderVariable);
    return new StartedShell(process, launch.nonce, launch.printsNote, deferred,
      Object.entries(environment).find(([t]) => this.toVariableKey(t) === temporaryKey)?.[1] ?? null);
  }

  private static sudoArgumentsOf(launch: ShellLaunch): readonly string[] {
    const preserved: readonly string[] = [Resources.sudoAlwaysPreserved, ...Object.keys(launch.environment)];
    return [`${Resources.sudoPreserveOption}${preserved.join(Resources.sudoVariableSeparator)}`, Resources.sudoOptionsEnd, launch.file, launch.args].flat();
  }

  private inFolder(shell: Shell, folder: string): Shell {
    if (shell.kind !== TerminalShellKind.Wsl)
      return shell;
    return new Shell(shell.id, shell.name, shell.kind, shell.file,
      [...shell.args, Resources.wslFolderArgument, folder === this.homeFolder ? Resources.wslHomeFolder : folder], shell.isDefault, shell.startCommand);
  }

  private withVariables(environment: Readonly<Record<string, string>>, variables: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
    const names: ReadonlySet<string> = new Set(Object.keys(variables).map(t => this.toVariableKey(t)));
    return Object.fromEntries([
      ...Object.entries(environment).filter(([t]) => !names.has(this.toVariableKey(t))),
      ...Object.entries(variables)]);
  }

  private async readEnvironmentAsync(): Promise<Readonly<Record<string, string>>> {
    const environment: Readonly<Record<string, string | undefined>> = await this.environment.readAsync();
    this.ensureRunning();
    return TerminalHost.toTerminalEnvironment(environment);
  }

  private static toTerminalEnvironment(environment: Readonly<Record<string, string | undefined>>): Readonly<Record<string, string>> {
    const terminalEnvironment: Record<string, string> = {};
    for (const [name, value] of Object.entries(environment)) {
      if (!Object.isUndefined(value) && !Resources.hostVariables.includes(name.toUpperCase()))
        terminalEnvironment[name] = value;
    }
    terminalEnvironment[Resources.termVariable] = Resources.terminalName;
    terminalEnvironment[Resources.colorTermVariable] = Resources.colorTerm;
    return terminalEnvironment;
  }
}
