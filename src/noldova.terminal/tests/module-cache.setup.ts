/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ModuleCache } from "./fixtures/module-cache.fixture.ts";

/** Runs once, before the first test file starts. */
export default async function setup(): Promise<void> {
  if (process.platform === "win32")
    await ModuleCache.fillAsync();
}
