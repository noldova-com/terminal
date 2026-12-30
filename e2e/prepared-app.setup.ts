/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import path from "node:path";

/** Prepares the app that `npm run build:app` built, so that the tests can start it. */
export default function prepareApp(): void {
  // The integrity level of a program that runs as administrator. The app keeps no terminal's text there, which most of these tests are about.
  if (process.platform === "win32" && spawnSync("whoami", ["/groups"], { encoding: "utf8" }).stdout.includes("S-1-16-12288"))
    throw new Error("These tests need an account or a session without administrator rights: as administrator the app keeps no terminal's text.");
  const result: SpawnSyncReturns<string> = spawnSync(process.execPath, ["node_modules/@noldova/desktop.build/services/desktop/development-binary.js"],
    { cwd: path.resolve("app"), encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(`The app isn't ready to start; build it with "npm run install:app" and "npm run build:app". ${result.stderr}`);
}
