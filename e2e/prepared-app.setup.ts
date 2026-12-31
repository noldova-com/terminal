/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { SpawnSyncReturns } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { OwnHome } from "./fixtures/own-home.fixture.ts";
import { PowerShellCheck } from "./fixtures/power-shell-check.fixture.ts";
import { Probe } from "./fixtures/probe.fixture.ts";

/** How long the app's own program may take, which is fetched when it isn't there yet. */
const APP_LIMIT: number = 300_000;

/** Prepares the app that `npm run build:app` built, so that the tests can start it. */
export default async function prepareAppAsync(): Promise<void> {
  const result: SpawnSyncReturns<string> = Probe.run("whether the app is ready to start", process.execPath,
    ["node_modules/@noldova/desktop.build/services/desktop/development-binary.js"], { cwd: path.resolve("app") }, APP_LIMIT);
  if (result.status !== 0)
    throw new Error(`The app isn't ready to start; build it with "npm run install:app" and "npm run build:app". ${result.stderr}`);
  if (process.platform === "win32")
    await requireOwnFoldersAsync();
}

/** Checks the PowerShells the app would start, with the variables the tests give it. */
async function requireOwnFoldersAsync(): Promise<void> {
  const folder: string = await mkdtemp(path.join(await realpath(tmpdir()), "home-"));
  try {
    await PowerShellCheck.requireAsync(await OwnHome.createAsync(path.join(folder, "home")), process.env);
  }
  finally {
    await rm(folder, { recursive: true, force: true });
  }
}
