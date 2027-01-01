/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";

import { FileSystemReader } from "../src/services/file-system.reader.ts";
import { ShellLocator } from "../src/services/shell-locator.ts";
import { FakeCommandRunner } from "./fixtures/fake-command-runner.fixture.ts";
import { ModuleCache } from "./fixtures/module-cache.fixture.ts";
import { SharedModuleCache } from "./fixtures/shared-module-cache.fixture.ts";

/** Runs once, before the first test file starts, whose processes take these variables over. */
export default async function setup(): Promise<() => Promise<void>> {
  if (process.platform !== "win32")
    return () => Promise.resolve();
  const locator: ShellLocator = new ShellLocator(process.platform, process.arch, process.env, null, new FileSystemReader(), new FakeCommandRunner(), new FakeModuleLog());
  return SharedModuleCache.shareAsync(process.env, async () => new ModuleCache().fillAsync(await ModuleCache.locateAsync(locator)));
}
