/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename } from "node:fs/promises";
import path from "node:path";

import { RemovedFiles } from "../../src/undo/services/removed-files.ts";

export function removedFilesIn(root: string): RemovedFiles {
  const trash: string = path.join(root, "trash");
  return new RemovedFiles(path.join(root, "removed"), {
    moveAsync: async (folder, name) => {
      await mkdir(trash, { recursive: true });
      // As a system's trash does, it gives another name to an item whose name is there already.
      const isTaken: boolean = (await readdir(trash)).includes(name);
      await rename(path.join(folder, name), path.join(trash, isTaken ? `${name} ${randomUUID()}` : name));
    }
  });
}
