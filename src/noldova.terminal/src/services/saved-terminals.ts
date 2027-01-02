/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type IModuleLog, Migration } from "@noldova/desktop.runtime";
import { Resources as ProtocolResources, TerminalSize } from "@noldova/terminal.protocol";

import type { ITerminalDatabase } from "../interfaces/i-terminal-database.ts";
import { ClearPlace } from "../models/clear-place.ts";
import { SavedTerminal } from "../models/saved-terminal.ts";
import { Resources } from "../resources.ts";
import { FailureText } from "./failure-text.ts";

export class SavedTerminals {
  /** The steps of the module's database, in which earlier versions kept the terminals. */
  public static readonly migrations: readonly Migration[] = [
    new Migration(Resources.savedTerminalsCreateTerminalsMigration, [Resources.savedTerminalsCreateTerminalsStatement]),
    new Migration(Resources.savedTerminalsAddOwnerMigration, [Resources.savedTerminalsAddOwnerStatement]),
    new Migration(Resources.savedTerminalsAddOpensTabMigration, [Resources.savedTerminalsAddOpensTabStatement]),
    new Migration(Resources.savedTerminalsAddNameMigration, [Resources.savedTerminalsAddNameStatement]),
    new Migration(Resources.savedTerminalsAddFolderReportedMigration, [Resources.savedTerminalsAddFolderReportedStatement]),
    new Migration(Resources.savedTerminalsAddSizeMigration, [Resources.savedTerminalsAddColumnsStatement, Resources.savedTerminalsAddRowsStatement]),
    new Migration(Resources.savedTerminalsAddWindowKeyMigration, [Resources.savedTerminalsAddWindowKeyStatement])
  ];

  private readonly database: Pick<ITerminalDatabase, "readAll" | "run">;
  private readonly log: IModuleLog;

  public constructor(database: Pick<ITerminalDatabase, "readAll" | "run">, log: IModuleLog) {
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
        SavedTerminals.readSize(t[Resources.savedTerminalsColumnsColumn], t[Resources.savedTerminalsRowsColumn]),
        Object.isNull(t[Resources.savedTerminalsWindowKeyColumn]) ? null : String(t[Resources.savedTerminalsWindowKeyColumn]),
        new ClearPlace(Number(t[Resources.savedTerminalsClearedNumberColumn]), Number(t[Resources.savedTerminalsClearedCountColumn])),
        Object.isNull(t[Resources.savedTerminalsShownShellColumn]) ? null : String(t[Resources.savedTerminalsShownShellColumn])));
  }

  public save(terminal: SavedTerminal): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(terminal.sessionId, t), () => this.database.run(Resources.savedTerminalsSaveStatement,
      terminal.sessionId, terminal.shellId, terminal.folder, terminal.isPanelTerminal ? 1 : 0, terminal.owner, terminal.opensTab ? 1 : 0,
      terminal.isFolderReported ? 1 : 0, terminal.windowKey));
  }

  public moveTo(sessionId: string, folder: string, isReported: boolean = false): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsMoveStatement,
      folder, isReported ? 1 : 0, sessionId));
  }

  /** Keeps the size a terminal had, so that its shell starts at it in the next run. */
  public resize(sessionId: string, size: TerminalSize): void {
    this.write(t => Resources.formatSavedTerminalUnwritable(sessionId, t), () => this.database.run(Resources.savedTerminalsResizeStatement,
      size.columns, size.rows, sessionId));
  }

  public moveToWindow(sessionId: string, windowKey: string | null): void {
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

  /** A size no terminal can have counts as none, so that it costs no terminal its place. */
  private static readSize(columns: unknown, rows: unknown): TerminalSize | null {
    return SavedTerminals.isWithin(columns, ProtocolResources.minimumColumns, ProtocolResources.maximumColumns)
      && SavedTerminals.isWithin(rows, ProtocolResources.minimumRows, ProtocolResources.maximumRows) ? new TerminalSize(columns, rows) : null;
  }

  private static isWithin(value: unknown, least: number, most: number): value is number {
    return Object.isNumber(value) && value >= least && value <= most;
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
