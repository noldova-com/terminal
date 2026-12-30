/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Migration } from "@noldova/desktop.runtime";

import { Resources } from "../resources.ts";

/**
 * Every step that made the module's database what it is, whichever table it's for. A database remembers its steps by name and place, and opens only when they
 * match this list from its start. So a new step goes to the very end, and the ones here never move or change.
 */
export class DatabaseSteps {
  public static readonly all: readonly Migration[] = [
    new Migration(Resources.savedTerminalsCreateTerminalsMigration, [Resources.savedTerminalsCreateTerminalsStatement]),
    new Migration(Resources.savedTerminalsAddOwnerMigration, [Resources.savedTerminalsAddOwnerStatement]),
    new Migration(Resources.savedTerminalsAddOpensTabMigration, [Resources.savedTerminalsAddOpensTabStatement]),
    new Migration(Resources.savedTerminalsAddNameMigration, [Resources.savedTerminalsAddNameStatement]),
    new Migration(Resources.savedTerminalsAddFolderReportedMigration, [Resources.savedTerminalsAddFolderReportedStatement]),
    new Migration(Resources.savedTerminalsAddNonceMigration, [Resources.savedTerminalsAddNonceStatement]),
    new Migration(Resources.savedTerminalsAddCommandsMigration, [Resources.savedTerminalsAddCommandsStatement]),
    new Migration(Resources.savedTerminalsAddWindowKeyMigration, [Resources.savedTerminalsAddWindowKeyStatement]),
    new Migration("create-machines", [
      "CREATE TABLE machines (id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, port INTEGER, has_user INTEGER NOT NULL, position INTEGER NOT NULL)"
    ]),
    new Migration(Resources.savedTerminalsAddClearedMigration, [Resources.savedTerminalsAddClearedStatement]),
    new Migration("create-machine-sections", ["CREATE TABLE machine_sections (name TEXT PRIMARY KEY, is_open INTEGER NOT NULL)"])
  ];
}
