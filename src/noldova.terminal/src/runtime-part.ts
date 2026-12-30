/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { rm } from "node:fs/promises";
import { homedir, release, tmpdir } from "node:os";
import path from "node:path";

import { JsonException } from "@noldova/context.json";
import { type IModuleLog, type IModuleTrash, type IRuntimePart, type IRuntimePartContext, type Migration, WindowsDriveReader } from "@noldova/desktop.runtime";
import { TerminalNames } from "@noldova/terminal.protocol";

import { LocalAi } from "./ai/local-ai.ts";
import { ConnectedMachines } from "./machines/connected-machines.ts";
import { SavedMachines } from "./machines/saved-machines.ts";
import { UnsupportedSystemException } from "./exceptions/unsupported-system.exception.ts";
import type { IEnvironmentSource } from "./interfaces/i-environment-source.ts";
import type { IFolderAccess } from "./interfaces/i-folder-access.ts";
import { EnvironmentTools } from "./models/environment-tools.ts";
import { RequestClient } from "./models/request-client.ts";
import type { SystemShortfall } from "./models/system-shortfall.ts";
import { TerminalEvents } from "./models/terminal-events.ts";
import type { TerminalInputState } from "./models/terminal-input-state.ts";
import { Resources } from "./resources.ts";
import { AgentTerminals } from "./services/agent-terminals.ts";
import { CommandDescriber } from "./services/command-describer.ts";
import { CommandPromptFolders } from "./services/command-prompt-folders.ts";
import { CommandRunner } from "./services/command-runner.ts";
import { CompletionSource } from "./services/completion-source.ts";
import { ContextPtySpawner } from "./services/context-pty-spawner.ts";
import { FileSystemWriter } from "./services/file-system-writer.ts";
import { FileSystemReader } from "./services/file-system.reader.ts";
import { FolderAccess } from "./services/folder-access.ts";
import { KeptOutputFolder } from "./services/kept-output-folder.ts";
import { LatestEnvironment } from "./services/latest-environment.ts";
import { LineProcessStarter } from "./services/line-process-starter.ts";
import { MacEnvironment } from "./services/mac-environment.ts";
import { ProcessSignaller } from "./services/process-signaller.ts";
import { DiskRoom } from "./services/disk-room.ts";
import { FailureText } from "./services/failure-text.ts";
import { PrivateFolder } from "./services/private-folder.ts";
import { DatabaseSteps } from "./services/database-steps.ts";
import { SavedTerminals } from "./services/saved-terminals.ts";
import { ShellEnvironment } from "./services/shell-environment.ts";
import { ShellIntegration } from "./services/shell-integration.ts";
import { ShellLocator } from "./services/shell-locator.ts";
import { SshHosts } from "./services/ssh-hosts.ts";
import { SystemRequirements } from "./services/system-requirements.ts";
import { TerminalHistoryFolder } from "./services/terminal-history-folder.ts";
import { TerminalHost } from "./services/terminal-host.ts";
import { TerminalOwnerService } from "./services/terminal-owner.service.ts";
import { TerminalTools } from "./tools/services/terminal-tools.ts";
import { RemovedFiles } from "./undo/services/removed-files.ts";
import { SnapshotJournal } from "./undo/services/snapshot-journal.ts";
import { UndoHistory } from "./undo/services/undo-history.ts";

export class RuntimePart implements IRuntimePart {
  public readonly migrations: readonly Migration[] = DatabaseSteps.all;
  private terminals: AgentTerminals | null = null;
  private tools: TerminalTools | null = null;
  private environment: IEnvironmentSource | null = null;
  private room: DiskRoom | null = null;
  private ai: LocalAi | null = null;

  public async activateAsync(context: IRuntimePartContext): Promise<void> {
    const shortfall: SystemShortfall | null = SystemRequirements.findShortfall(process.platform, release(), process.report.getReport());
    if (!Object.isNull(shortfall)) {
      const error: UnsupportedSystemException = new UnsupportedSystemException(shortfall.requirement, shortfall.found);
      context.log.write(error.message);
      throw error;
    }
    const reader: FileSystemReader = new FileSystemReader();
    const writer: FileSystemWriter = new FileSystemWriter();
    const runner: CommandRunner = new CommandRunner(context);
    const drives: WindowsDriveReader = WindowsDriveReader.create();
    const access: IFolderAccess | null = FolderAccess.create(process.platform, runner, process.env);
    const signaller: ProcessSignaller = new ProcessSignaller();
    const environment: IEnvironmentSource = ShellEnvironment.create(process.platform, process.env,
      new EnvironmentTools(new LineProcessStarter(context), runner, reader, writer, access, tmpdir(), signaller, process.pid), context.log,
      Intl.DateTimeFormat().resolvedOptions().locale, MacEnvironment.hasSystemLocaleAsync);
    environment.start();
    const historyFolder: TerminalHistoryFolder = new TerminalHistoryFolder(writer, reader, signaller, tmpdir(), process.pid, context.log, access);
    historyFolder.start();
    try {
      const workFolder: string = await context.getWorkFolderAsync();
      const events: TerminalEvents = new TerminalEvents(
        context.declareEvent(TerminalNames.outputEvent),
        context.declareEvent(TerminalNames.exitedEvent),
        context.declareEvent(TerminalNames.restartedEvent),
        context.declareEvent(TerminalNames.titleChangedEvent),
        context.declareEvent(TerminalNames.cwdChangedEvent),
        context.declareEvent(TerminalNames.detachedEvent),
        context.declareEvent(TerminalNames.closedEvent),
        context.declareEvent(TerminalNames.openedEvent),
        context.declareEvent(TerminalNames.launchCommandEndedEvent),
        context.declareEvent(TerminalNames.runOpenedEvent),
        context.declareEvent(TerminalNames.runEndedEvent),
        context.declareEvent(TerminalNames.renamedEvent),
        context.declareEvent(TerminalNames.movedEvent),
        context.declareEvent(TerminalNames.commandAddedEvent),
        context.declareEvent(TerminalNames.commandRecordedEvent),
        context.declareEvent(TerminalNames.commandStartedEvent),
        context.declareEvent(TerminalNames.outputStartedEvent),
        context.declareEvent(TerminalNames.outputPrintedEvent),
        context.declareEvent(TerminalNames.commandEndedEvent),
        context.declareEvent(TerminalNames.promptStartedEvent),
        context.declareEvent(TerminalNames.screenChangedEvent),
        context.declareEvent(TerminalNames.shellsChangedEvent));
      const locator: ShellLocator = new ShellLocator(process.platform, process.arch, process.env, ShellLocator.readUserShell(), reader, runner, context.log,
        new SshHosts(reader, homedir(), context.log), new SavedMachines(context));
      await PrivateFolder.closeToOthersAsync(context.moduleFolder, access, process.platform, t => context.log.write(t));
      const room: DiskRoom = new DiskRoom(context.moduleFolder);
      this.room = room;
      await room.startAsync();
      const outputs: KeptOutputFolder = new KeptOutputFolder(path.join(context.moduleFolder, "output"), access, runner, process.platform,
        () => context.settings.read(Resources.keepOutputSetting) !== false && context.settings.read(Resources.restoreTerminalsSetting) !== false, t => context.log.write(t), () => !room.isLow,
        () => context.settings.read(Resources.keepSshOutputSetting) === true);
      await outputs.startAsync();
      const makePrivateAsync: (folder: string) => Promise<void> = t => PrivateFolder.prepareAsync(t, access, runner, process.platform, u => context.log.write(u));
      const host: TerminalHost = new TerminalHost(
        new ContextPtySpawner(context),
        reader,
        new ShellIntegration(writer, tmpdir(), context.log, access, context.settings, process.platform),
        historyFolder,
        locator,
        process.platform,
        release(),
        new LatestEnvironment(environment, process.env),
        homedir(),
        context.log,
        events,
        new SavedTerminals(context.database, context.log),
        new CompletionSource(reader, runner, process.platform, homedir(), context.log, drives),
        await RuntimePart.openJournalAsync(workFolder, RuntimePart.toUndoHistory(context, makePrivateAsync), makePrivateAsync, context.trash, () => context.settings.read(Resources.undoIgnoreFilesSetting) !== false,
          () => context.settings.read(Resources.undoSetting) !== false, context.log),
        new CommandDescriber(runner, context.log),
        context,
        new CommandPromptFolders(reader, drives, runner, process.env[Resources.systemRootVariable]), outputs, room);
      for (const name of TerminalNames.methods)
        context.registerMethod(name, { handleAsync: t => host.handleAsync(name, t.payload, RequestClient.fromContext(t)) });
      context.registerMethod("terminal.commandOutput", { handleAsync: async t => {
        const { sessionId, commandId, start } = Object(t.payload) as Readonly<Record<string, unknown>>;
        if (!Object.isString(sessionId) || !Number.isSafeInteger(commandId) || !Number.isSafeInteger(start) || Number(start) < 0)
          throw new JsonException("The request must name a terminal, a command and a line.", "$");
        return host.readCommandOutputAsync(sessionId, Number(commandId), Number(start), RequestClient.fromContext(t));
      } });
      context.registerMethod("terminal.findCommand", { handleAsync: async t => {
        const { sessionId, commandId, line, isUp } = Object(t.payload) as Readonly<Record<string, unknown>>;
        if (!Object.isString(sessionId) || !Object.isNumber(line) || !Object.isBoolean(isUp))
          throw new JsonException("The request must name a terminal, a line and a direction.", "$");
        return await host.findCommandAsync(sessionId, Object.isNumber(commandId) ? commandId : null, line, isUp, RequestClient.fromContext(t));
      } });
      context.registerMethod("terminal.clearText", { handleAsync: async t => {
        const { sessionId } = Object(t.payload) as Readonly<Record<string, unknown>>;
        if (!Object.isString(sessionId))
          throw new JsonException("The request must name a terminal.", "$");
        host.clear(sessionId, RequestClient.fromContext(t));
        return null;
      } });
      context.registerMethod("terminal.commandList", { handleAsync: async t => ({ commands: await host.listCommandsAsync(RequestClient.fromContext(t)) }) });
      context.registerMethod("terminal.currentFolder", { handleAsync: async t => {
        const { sessionId } = Object(t.payload) as Readonly<Record<string, unknown>>;
        if (!Object.isString(sessionId))
          throw new JsonException("The request must name a terminal.", "$");
        return { folder: host.readCurrentFolder(sessionId, RequestClient.fromContext(t)) };
      } });
      const connected: ConnectedMachines = new ConnectedMachines(runner, process.platform);
      context.registerMethod("terminal.machinesOpen", { handleAsync: async t => ({ terminals: await connected.readAsync(host.openedTerminals(RequestClient.fromContext(t))) }) });
      context.registerMethod("terminal.machineSettings", { handleAsync: async t => {
        const address: string = SavedMachines.readAddress(t.payload);
        const file: string | null = await locator.findSshAsync();
        return Object.isNull(file) ? { hostName: null, port: null, userName: null } : await connected.readSettingsAsync(file, address);
      } });
      this.ai = new LocalAi(context, host);
      const roomChanged = context.declareEvent("terminal.diskRoomChanged");
      room.onChanged(t => roomChanged.publish({ isLow: t }));
      context.registerMethod("terminal.diskRoom", { handleAsync: () => Promise.resolve({ isLow: room.isLow }) });
      context.registerMethod("terminal.inputStates", { handleAsync: async t => {
        const { sessionIds } = Object(t.payload) as Readonly<Record<string, unknown>>;
        if (!Array.isArray(sessionIds) || !sessionIds.every(u => Object.isString(u)))
          throw new JsonException("The request must name terminals.", "$");
        const states: readonly TerminalInputState[] = await host.readInputStatesAsync(sessionIds, RequestClient.fromContext(t));
        return { states: states.map(u => ({ state: u.state, isRemote: u.isRemote })) };
      } });
      context.registerMethod("terminal.inputShared", { handleAsync: async t => {
        const { sessionId, data, receivers } = Object(t.payload) as Readonly<Record<string, unknown>>;
        if (!Object.isString(sessionId) || !Object.isString(data) || data.length === 0 || !Number.isSafeInteger(receivers))
          throw new JsonException("The request must name a terminal, what to type and the number of its receivers.", "$");
        return await host.inputSharedAsync(sessionId, data, Number(receivers), RequestClient.fromContext(t));
      } });
      context.registerMethod("terminal.enterLine", { handleAsync: async t => {
        const { sessionId, text, end, until } = Object(t.payload) as Readonly<Record<string, unknown>>;
        if (!Object.isString(sessionId) || !Object.isString(text) || text.length > 0 && !Resources.plainLines.test(text) || end !== Resources.enterKey && end !== Resources.interruptKey || !Number.isFinite(until))
          throw new JsonException("The request must name a terminal, a text, the key that ends it and until when it may be entered.", "$");
        return { isEntered: await host.enterLineAsync(sessionId, text, end, Number(until), RequestClient.fromContext(t)) };
      } });
      context.onWindowKeys(t => host.followWindowKeys(t));
      context.onClientClosed(t => host.closeConnectionAsync(t.connection, t.window, t.isForgotten ? t.windowKey : null));
      void host.letGoStrayShellsAsync();
      context.publishService(Resources.ownersService, new TerminalOwnerService(host));
      const terminals: AgentTerminals = new AgentTerminals(host, writer, workFolder, context.log);
      const tools: TerminalTools = new TerminalTools(terminals);
      tools.publish(context.tools, context.log);
      this.terminals = terminals;
      this.tools = tools;
      this.environment = environment;
    }
    catch (error: unknown) {
      this.room?.stop();
      environment.end();
      await historyFolder.removeAsync();
      throw error;
    }
  }

  public async deactivateAsync(): Promise<void> {
    const terminals: AgentTerminals | null = this.terminals;
    const environment: IEnvironmentSource | null = this.environment;
    this.ai?.dispose();
    this.ai = null;
    this.room?.stop();
    this.room = null;
    this.tools?.dispose();
    this.tools = null;
    this.terminals = null;
    this.environment = null;
    try {
      await terminals?.endAllAsync();
    }
    finally {
      environment?.end();
    }
  }

  private static toUndoHistory(context: IRuntimePartContext, makeFolderAsync: (folder: string) => Promise<void>): UndoHistory {
    const folder: string = path.join(context.moduleFolder, Resources.undoHistoryFolder);
    return new UndoHistory(folder, () => {
      const size: unknown = context.settings.read(Resources.undoSizeSetting);
      return Object.isNumber(size) && size > 0 ? size * Resources.undoSizeUnit : null;
    }, () => {
      const days: unknown = context.settings.read(Resources.undoDaysSetting);
      return Object.isNumber(days) ? days : Resources.undoDays;
    }, () => makeFolderAsync(folder), path.join(context.moduleFolder, Resources.earlierUndoHistoryFolder));
  }

  private static async openJournalAsync(workFolder: string, history: UndoHistory, makePrivateAsync: (folder: string) => Promise<void>, trash: IModuleTrash,
    followsIgnoreFiles: () => boolean, isOn: () => boolean, log: IModuleLog): Promise<SnapshotJournal> {
    const store: string = path.join(workFolder, Resources.undoFolder);
    await rm(store, { recursive: true, force: true });
    const removed: RemovedFiles = new RemovedFiles(path.join(workFolder, Resources.removedFolder), trash);
    const journal: SnapshotJournal = new SnapshotJournal(store, process.platform, removed, undefined, undefined, undefined, undefined, undefined, history,
      followsIgnoreFiles, undefined, makePrivateAsync);
    try {
      await journal.openAsync();
    }
    catch (error: unknown) {
      log.write(`The commands that can be undone from before the restart could not be read: ${FailureText.read(error)}`);
    }
    // The app can have ended after the setting was saved and before the commands were let go.
    if (!isOn())
      await journal.clearAsync().catch((error: unknown) => log.write(`The commands from before undo was switched off could not all be removed: ${FailureText.read(error)}`));
    return journal;
  }
}
