/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, it } from "vitest";

import { LocalFiles } from "../../src/services/local-files.ts";

describe("LocalFiles", () => {
  it("finds, copies, empties and removes a file, and renames one in place of another", async () => {
    const folder: string = mkdtempSync(path.join(tmpdir(), "terminal-files-"));
    const [first, second]: readonly [string, string] = [path.join(folder, "first"), path.join(folder, "second")];
    const files: LocalFiles = new LocalFiles(process.platform);
    try {
      writeFileSync(first, "text");

      files.copy(first, second);
      assert.deepEqual([files.exists(first), files.exists(second)], [true, true]);
      writeFileSync(first, "newer");
      await files.renameAsync(first, second);

      assert.deepEqual([files.exists(first), readFileSync(second, "utf8")], [false, "newer"]);
      files.empty(second);
      assert.equal(readFileSync(second, "utf8"), String.empty);
      files.remove(second);
      files.remove(second);
      assert.deepEqual(readdirSync(folder), []);
    }
    finally {
      rmSync(folder, { recursive: true });
    }
  });

  it.skipIf(process.platform === "win32")("doesn't count a file as gone that it can't look for", () => {
    const folder: string = mkdtempSync(path.join(tmpdir(), "terminal-files-"));
    try {
      chmodSync(folder, 0o000);

      assert.throws(() => new LocalFiles(process.platform).exists(path.join(folder, "file")), /EACCES/u);
    }
    finally {
      chmodSync(folder, 0o700);
      rmSync(folder, { recursive: true });
    }
  });

  it("tries again on Windows while another program has the file open", async () => {
    const tried: string[] = [];

    await new LocalFiles("win32", (from, to) => {
      if (tried.push(`${from} ${to}`) < 2)
        throw new Error("EPERM");
    }).renameAsync("old", "new");

    assert.deepEqual(tried, ["old new", "old new"]);
  });

  it("gives up after a second on Windows, and at once elsewhere", async () => {
    for (const [platform, expected] of [["win32", 1_000], ["linux", 0]] as const) {
      const error: Error = new Error("EPERM");
      let waited: number = 0;
      const files: LocalFiles = new LocalFiles(platform, () => {
        throw error;
      }, t => {
        waited += t;
        return Promise.resolve();
      });

      await assert.rejects(files.renameAsync("old", "new"), (t: unknown) => t === error);

      assert.equal(waited, expected, platform);
    }
  });
});
