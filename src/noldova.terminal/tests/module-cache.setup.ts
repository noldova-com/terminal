/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { SharedModuleCache } from "./fixtures/shared-module-cache.fixture.ts";

/** Runs once, before the first test file starts, whose processes take these variables over. */
export default async function setup(): Promise<() => Promise<void>> {
  return process.platform === "win32" ? SharedModuleCache.shareAsync(process.env) : () => Promise.resolve();
}
