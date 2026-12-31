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
  const result: SpawnSyncReturns<string> = spawnSync(process.execPath, ["node_modules/@noldova/desktop.build/services/desktop/development-binary.js"],
    { cwd: path.resolve("app"), encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(`The app isn't ready to start; build it with "npm run install:app" and "npm run build:app". ${result.stderr}`);
}
