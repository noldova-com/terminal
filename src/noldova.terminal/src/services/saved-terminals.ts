/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IModuleDatabase, IModuleLog } from "@noldova/desktop.runtime";

import { KeptCommand } from "../models/kept-command.ts";
import { SavedTerminal } from "../models/saved-terminal.ts";
import { Resources } from "../resources.ts";
import { FailureText } from "./failure-text.ts";

export class SavedTerminals {
  private readonly database: IModuleDatabase;
  private readonly log: IModuleLog;

  public constructor(database: IModuleDatabase, log: IModuleLog) {
    this.database = database;
    this.log = log;
  }

  public list(): readonly SavedTerminal[] {
    return this.database
      .readAll(Resources.savedTerminalsListQuery)
      .map(t => new SavedTerminal(String(t[Resources.savedTerminalsSessionIdColumn]), String(t[Resources.savedTerminalsShellIdColumn]),
        String(t[Resources.savedTerminalsFolderColumn]), Number(t[Resources.savedTerminalsIsPanelTerminalColumn]) === 1,
        Object.isNull(t[Resources.savedTerminalsOwnerColumn]) ? null : String(t[Resources.savedTerminalsOwnerColumn]),
        Number(t[Resources.savedTerminalsOpensTabColumn]) === 1,
        Object.isNull(t[Resources.savedTerminalsNameColumn]) ? null : String(t[Resources.savedTerminalsNameColumn]),
        Number(t[Resources.savedTerminalsIsFolderReportedColumn]) === 1,
        Object.isNull(t[Resources.savedTerminalsNonceColumn]) ? null : String(t[Resources.savedTerminalsNonceColumn]),
        KeptCommand.fromText(Object.isNull(t[Resources.savedTerminalsCommandsColumn]) ? null : String(t[Resources.savedTerminalsCommandsColumn])),
        Object.isNull(t[Resources.savedTerminalsWindowKeyColumn]) ? null : String(t[Resources.savedTerminalsWindowKeyColumn]),
        Object.isNull(t[Resources.savedTerminalsClearedColumn]) ? null : String(t[Resources.savedTerminalsClearedColumn])));
  }

  public save(terminal: SavedTerminal): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(terminal.sessionId, t), () => this.database.run(Resources.savedTerminalsSaveStatement,
      terminal.sessionId, terminal.shellId, terminal.folder, terminal.isPanelTerminal ? 1 : 0, terminal.owner, terminal.opensTab ? 1 : 0,
      terminal.isFolderReported ? 1 : 0, terminal.nonce, terminal.windowKey));
  }

  public keepNonce(sessionId: string, nonce: string | null): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsKeepNonceStatement,
      nonce, sessionId));
  }

  public keepCommands(sessionId: string, commands: readonly KeptCommand[]): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsKeepCommandsStatement,
      commands.length === 0 ? null : KeptCommand.toText(commands), sessionId));
  }

  public keepCleared(sessionId: string, mark: string | null): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsKeepClearedStatement,
      mark, sessionId));
  }

  public moveTo(sessionId: string, folder: string, isReported: boolean = false): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsMoveStatement,
      folder, isReported ? 1 : 0, sessionId));
  }

  public moveToWindow(sessionId: string, windowKey: string): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsMoveToWindowStatement,
      windowKey, sessionId));
  }

  public rename(sessionId: string, name: string | null): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsRenameStatement,
      name, sessionId));
  }

  public forget(sessionId: string): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsForgetStatement, sessionId));
  }

  public forgetOwner(owner: string): void {
    this.write(t => Resources.formatOwnerTerminalsUnwritable(owner, t), () => this.database.run(Resources.savedTerminalsForgetOwnerStatement, owner));
  }

  private write(format: (message: string) => string, action: () => void): void {
    try {
      action();
    }
    catch (error: unknown) {
      this.log.write(format(FailureText.read(error)));
    }
  }
}
