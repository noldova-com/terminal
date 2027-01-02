/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, it } from "vitest";

import { FileRenamer } from "../../src/services/file-renamer.ts";

describe("FileRenamer", () => {
  it("renames a file", async () => {
    const folder: string = mkdtempSync(path.join(tmpdir(), "terminal-renamer-"));
    try {
      writeFileSync(path.join(folder, "old"), String.empty);

      await new FileRenamer(process.platform).renameAsync(path.join(folder, "old"), path.join(folder, "new"));

      assert.deepEqual(readdirSync(folder), ["new"]);
    }
    finally {
      rmSync(folder, { recursive: true });
    }
  });

  it("tries again on Windows while another program has the file open", async () => {
    const tried: string[] = [];

    await new FileRenamer("win32", (from, to) => {
      if (tried.push(`${from} ${to}`) < 2)
        throw new Error("EPERM");
    }).renameAsync("old", "new");

    assert.deepEqual(tried, ["old new", "old new"]);
  });

  it("gives up after a second on Windows, and at once elsewhere", async () => {
    for (const [platform, expected] of [["win32", 1_000], ["linux", 0]] as const) {
      const error: Error = new Error("EPERM");
      let waited: number = 0;
      const renamer: FileRenamer = new FileRenamer(platform, () => {
        throw error;
      }, t => {
        waited += t;
        return Promise.resolve();
      });

      await assert.rejects(renamer.renameAsync("old", "new"), (t: unknown) => t === error);

      assert.equal(waited, expected, platform);
    }
  });
});
