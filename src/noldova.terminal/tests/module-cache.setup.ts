/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";

import { FileSystemReader } from "../src/services/file-system.reader.ts";
import { ShellLocator } from "../src/services/shell-locator.ts";
import { FakeCommandRunner } from "./fixtures/fake-command-runner.fixture.ts";
import { ModuleCache } from "./fixtures/module-cache.fixture.ts";

/** Runs once, before the first test file starts. */
export default async function setup(): Promise<void> {
  if (process.platform !== "win32")
    return;
  const locator: ShellLocator = new ShellLocator(process.platform, process.arch, process.env, null, new FileSystemReader(), new FakeCommandRunner(), new FakeModuleLog());
  for (const problem of await new ModuleCache().fillAsync(await ModuleCache.locateAsync(locator)))
    process.stderr.write(`PowerShell's module cache may be cold, so its tests may be slow: ${problem}\n`);
}
