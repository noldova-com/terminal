/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, it } from "vitest";

import { SharedModuleCache } from "./shared-module-cache.fixture.ts";

describe("SharedModuleCache", () => {
  let folder: string;
  let shared: string;

  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "shared-module-cache-"));
    shared = path.join(folder, "shared");
  });

  afterEach(() => rm(folder, { recursive: true, force: true }));

  it("names a copy that nobody can write, and leaves the shared file as it is", async () => {
    await writeFile(shared, "modules");
    const environment: Record<string, string | undefined> = { [SharedModuleCache.VARIABLE]: shared };

    const isCopied: boolean = await SharedModuleCache.copyAsync(environment, folder);

    const copy: string = environment[SharedModuleCache.VARIABLE] ?? String.empty;
    assert.deepEqual([isCopied, copy, await readFile(copy, "utf8")], [true, path.join(folder, "ModuleAnalysisCache"), "modules"]);
    assert.deepEqual([(await stat(copy)).mode & 0o222, ((await stat(shared)).mode & 0o200) > 0], [0, true]);
  });

  it("changes nothing when no file is shared, and fails when it can't be read", async () => {
    for (const environment of [{}, { [SharedModuleCache.VARIABLE]: String.empty }, { [SharedModuleCache.VARIABLE]: shared }]) {
      const before: Record<string, string | undefined> = { ...environment };

      assert.equal(await SharedModuleCache.copyAsync(environment, folder), false);
      assert.deepEqual(environment, before);
    }
    await assert.rejects(SharedModuleCache.copyAsync({ [SharedModuleCache.VARIABLE]: folder }, folder));
  });
});
