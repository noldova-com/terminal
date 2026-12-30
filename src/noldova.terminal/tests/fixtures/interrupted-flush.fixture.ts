/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

// A program of its own, so it can be ended for good while a flush's mark is in the folder: `node interrupted-flush.fixture.ts <folder>`. It prints the mark's
// name and kills itself before the mark is removed.
import "@noldova/context.core";

import { readdirSync, writeSync } from "node:fs";
import { promises as files } from "node:fs";
import path from "node:path";

import { FolderWatcher } from "../../src/undo/services/folder-watcher.ts";

const folder: string | undefined = process.argv[2];
if (Object.isUndefined(folder))
  throw new Error("The folder is missing.");
const watcher: FolderWatcher | null = await FolderWatcher.startAsync(folder, "win32");
const probe = await files.open(path.join(import.meta.dirname, "interrupted-flush.fixture.ts"), "r");
const handles = Object.getPrototypeOf(probe) as { stat: () => Promise<unknown> };
await probe.close();
handles.stat = async () => {
  writeSync(1, readdirSync(folder).join(" "));
  process.kill(process.pid, "SIGKILL");
};
await watcher?.flushAsync(5_000);
