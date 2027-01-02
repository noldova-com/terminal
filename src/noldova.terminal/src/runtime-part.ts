/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { homedir, release, tmpdir } from "node:os";

import { FolderProtectorFactory, type IRuntimePart, type IRuntimePartContext, type Migration, SystemCommand, WindowsDriveReader } from "@noldova/desktop.runtime";
import { TerminalNames } from "@noldova/terminal.protocol";

import { UnsupportedSystemException } from "./exceptions/unsupported-system.exception.ts";
import type { IEnvironmentSource } from "./interfaces/i-environment-source.ts";
import type { IFolderAccess } from "./interfaces/i-folder-access.ts";
import { EnvironmentTools } from "./models/environment-tools.ts";
import { RequestClient } from "./models/request-client.ts";
import type { SystemShortfall } from "./models/system-shortfall.ts";
import { TerminalEvents } from "./models/terminal-events.ts";
import { Resources } from "./resources.ts";
import { AgentTerminals } from "./services/agent-terminals.ts";
import { CommandDescriber } from "./services/command-describer.ts";
import { CommandPromptFolders } from "./services/command-prompt-folders.ts";
import { CommandRunner } from "./services/command-runner.ts";
import { CompletionSource } from "./services/completion-source.ts";
import { ContextPtySpawner } from "./services/context-pty-spawner.ts";
import { FileRenamer } from "./services/file-renamer.ts";
import { FileSystemWriter } from "./services/file-system-writer.ts";
import { FileSystemReader } from "./services/file-system.reader.ts";
import { FolderAccess } from "./services/folder-access.ts";
import { LatestEnvironment } from "./services/latest-environment.ts";
import { LineProcessStarter } from "./services/line-process-starter.ts";
import { MacEnvironment } from "./services/mac-environment.ts";
import { PrivateFolder } from "./services/private-folder.ts";
import { ProcessSignaller } from "./services/process-signaller.ts";
import { SavedTerminals } from "./services/saved-terminals.ts";
import { ShellEnvironment } from "./services/shell-environment.ts";
import { ShellIntegration } from "./services/shell-integration.ts";
import { ShellLocator } from "./services/shell-locator.ts";
import { SystemRequirements } from "./services/system-requirements.ts";
import type { TerminalDatabase } from "./services/terminal-database.ts";
import { TerminalDatabaseFile } from "./services/terminal-database-file.ts";
import { TerminalHistoryFolder } from "./services/terminal-history-folder.ts";
import { TerminalHost } from "./services/terminal-host.ts";
import { TerminalOwnerService } from "./services/terminal-owner.service.ts";
import { TerminalTools } from "./tools/services/terminal-tools.ts";

export class RuntimePart implements IRuntimePart {
  public readonly migrations: readonly Migration[] = SavedTerminals.migrations;
  private terminals: AgentTerminals | null = null;
  private tools: TerminalTools | null = null;
  private environment: IEnvironmentSource | null = null;
  private database: TerminalDatabase | null = null;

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
    await PrivateFolder.closeToOthersAsync(context.moduleFolder, FolderProtectorFactory.create(process.platform, new SystemCommand(), process.env), access, reader,
      process.platform, context.log);
    const signaller: ProcessSignaller = new ProcessSignaller();
    const environment: IEnvironmentSource = ShellEnvironment.create(process.platform, process.env,
      new EnvironmentTools(new LineProcessStarter(context), runner, reader, writer, access, tmpdir(), signaller, process.pid), context.log,
      Intl.DateTimeFormat().resolvedOptions().locale, MacEnvironment.hasSystemLocaleAsync);
    environment.start();
    const historyFolder: TerminalHistoryFolder = new TerminalHistoryFolder(writer, reader, signaller, tmpdir(), process.pid, context.log, access);
    historyFolder.start();
    const database: TerminalDatabase = await new TerminalDatabaseFile(context.moduleFolder, context.database, new FileRenamer(process.platform), context.log).openAsync();
    try {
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
        context.declareEvent(TerminalNames.commandStartedEvent),
        context.declareEvent(TerminalNames.outputStartedEvent),
        context.declareEvent(TerminalNames.outputPrintedEvent),
        context.declareEvent(TerminalNames.commandEndedEvent),
        context.declareEvent(TerminalNames.promptStartedEvent),
        context.declareEvent(TerminalNames.screenChangedEvent));
      const host: TerminalHost = new TerminalHost(
        new ContextPtySpawner(context),
        reader,
        new ShellIntegration(writer, tmpdir(), context.log, access, context.settings, process.platform),
        historyFolder,
        new ShellLocator(process.platform, process.arch, process.env, ShellLocator.readUserShell(), reader, runner, context.log),
        process.platform,
        release(),
        new LatestEnvironment(environment, process.env),
        homedir(),
        context.log,
        events,
        new SavedTerminals(database, context.log),
        new CompletionSource(reader, runner, process.platform, homedir(), context.log, drives),
        new CommandDescriber(runner, context.log),
        context,
        new CommandPromptFolders(reader, drives, runner, process.env[Resources.systemRootVariable]));
      for (const name of TerminalNames.methods)
        context.registerMethod(name, { handleAsync: t => host.handleAsync(name, t.payload, RequestClient.fromContext(t)) });
      context.onWindowKeys(t => host.followWindowKeys(t));
      context.onClientClosed(t => host.closeConnectionAsync(t.connection, t.window, t.isForgotten ? t.windowKey : null));
      context.publishService(Resources.ownersService, new TerminalOwnerService(host));
      const terminals: AgentTerminals = new AgentTerminals(host, writer, await context.getWorkFolderAsync(), context.log);
      const tools: TerminalTools = new TerminalTools(terminals);
      tools.publish(context.tools, context.log);
      this.terminals = terminals;
      this.tools = tools;
      this.environment = environment;
      this.database = database;
    }
    catch (error: unknown) {
      database.close();
      environment.end();
      await historyFolder.removeAsync();
      throw error;
    }
  }

  public async deactivateAsync(): Promise<void> {
    const terminals: AgentTerminals | null = this.terminals;
    const environment: IEnvironmentSource | null = this.environment;
    const database: TerminalDatabase | null = this.database;
    this.tools?.dispose();
    this.tools = null;
    this.terminals = null;
    this.environment = null;
    this.database = null;
    try {
      await terminals?.endAllAsync();
    }
    finally {
      environment?.end();
      // Last, since the end of the terminals writes their sizes.
      database?.close();
    }
  }
}
