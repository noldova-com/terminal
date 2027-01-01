/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { SharedModuleCache } from "./fixtures/shared-module-cache.fixture.ts";

/** Runs once, before the first test file starts, whose processes take these variables over. */
export default async function setup(): Promise<() => Promise<void>> {
  const folder: string = await mkdtemp(path.join(tmpdir(), "noldova-module-cache-"));
  if (process.platform === "win32")
    await SharedModuleCache.copyAsync(process.env, folder);
  return () => rm(folder, { recursive: true, force: true });
}
