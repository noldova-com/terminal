/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { OwnHome } from "./fixtures/own-home.fixture.ts";

/** Prepares the app that `npm run build:app` built, so that the tests can start it. */
export default async function prepareAppAsync(): Promise<void> {
  const result: SpawnSyncReturns<string> = spawnSync(process.execPath, ["node_modules/@noldova/desktop.build/services/desktop/development-binary.js"],
    { cwd: path.resolve("app"), encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(`The app isn't ready to start; build it with "npm run install:app" and "npm run build:app". ${result.stderr}`);
  if (process.platform === "win32")
    await requireOwnFoldersAsync();
}

/** Makes sure that PowerShell takes its profiles and its history from the tests' home, since a computer can have the person's folders at a fixed place. */
async function requireOwnFoldersAsync(): Promise<void> {
  const home: OwnHome = await OwnHome.createAsync(await mkdtemp(path.join(await realpath(tmpdir()), "home-")));
  try {
    for (const shell of ["powershell.exe", "pwsh.exe"]) {
      const { error, stdout }: SpawnSyncReturns<string> = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command",
        "$PROFILE.CurrentUserAllHosts; $PROFILE.CurrentUserCurrentHost; Import-Module PSReadLine; (Get-PSReadLineOption).HistorySavePath"],
      { encoding: "utf8", env: { ...process.env, ...home.environment } });
      // Not every computer has the newer PowerShell.
      if (!Object.isUndefined(error))
        continue;
      const files: readonly string[] = stdout.split(/\r?\n/u).filter(t => t.length > 0);
      if (files.length !== 3 || files.some(t => !t.toLowerCase().startsWith(home.folder.toLowerCase())))
        throw new Error(`The tests don't start here, since ${shell} would run the person's own profiles or write to the person's history: ${files.join(", ")}`);
    }
  }
  finally {
    await rm(home.folder, { recursive: true, force: true });
  }
}
