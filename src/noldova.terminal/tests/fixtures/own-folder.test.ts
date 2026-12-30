/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { describe, it, vi } from "vitest";

import { FakeRuntimePartContext } from "./fake-runtime-part-context.fixture.ts";
import { OwnFolder } from "./own-folder.fixture.ts";

const VARIABLE: string = "NOLDOVA_OWN_FOLDER_TEST";

describe("OwnFolder", () => {
  it.each(["nothing", "the test", "its end"])("removes the folder and restores the environment when %s fails", async failing => {
    const folders: string[] = [];
    const seen: (string | undefined)[] = [];
    const failure: Error = new Error("It failed.");

    const run: Promise<void> = OwnFolder.useAsync("noldova-terminal-own-", async folder => {
      folders.push(folder);
      await mkdir(join(folder, "inside"));
      vi.stubEnv(VARIABLE, "changed");
      if (failing === "the test")
        throw failure;
    }, () => {
      seen.push(process.env[VARIABLE]);
      return failing === "its end" ? Promise.reject(failure) : Promise.resolve();
    });

    if (failing === "nothing")
      await run;
    else
      await assert.rejects(run, failure);
    assert.deepEqual([folders.map(t => existsSync(t)), seen, process.env[VARIABLE]], [[false], ["changed"], undefined]);
  });

  it("removes the folder and restores the environment when the runtime's work folder could not be made", async () => {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    const folders: string[] = [];

    await assert.rejects(OwnFolder.useAsync("noldova-terminal-own-", async folder => {
      folders.push(folder);
      for (const name of ["TMPDIR", "TEMP", "TMP"])
        vi.stubEnv(name, join(folder, "missing"));
      await context.getWorkFolderAsync();
    }, () => context.endAsync()), { code: "ENOENT" });

    assert.deepEqual([folders.map(t => existsSync(t)), process.env["TEMP"]?.includes("missing") ?? false], [[false], false]);
  });
});
