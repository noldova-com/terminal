/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { appendFile, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, it } from "vitest";

import { SharedModuleCache } from "./shared-module-cache.fixture.ts";

class Pauses implements AsyncIterator<unknown> {
  public count: number = 0;
  public isEnded: boolean = false;

  public next(): Promise<IteratorResult<unknown>> {
    this.count++;
    return Promise.resolve({ done: false, value: undefined });
  }

  public return(): Promise<IteratorResult<unknown>> {
    this.isEnded = true;
    return Promise.resolve({ done: true, value: undefined });
  }
}

describe("SharedModuleCache", () => {
  let folder: string;
  let parent: string;
  let shared: string;
  let reports: string[];
  const report = (message: string): void => void reports.push(message);

  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "shared-module-cache-"));
    parent = path.join(folder, "copies");
    shared = path.join(folder, "shared");
    reports = [];
    await mkdir(parent);
  });

  afterEach(() => rm(folder, { recursive: true, force: true }));

  it("names a copy that nobody can write, and undoes it, each time it is asked", async () => {
    await writeFile(shared, "modules");
    const environment: Record<string, string | undefined> = { [SharedModuleCache.VARIABLE]: shared };

    for (let i = 0; i < 2; i++) {
      const undoAsync: () => Promise<void> = await SharedModuleCache.shareAsync(environment, fillNothingAsync, parent, report);

      const copy: string = environment[SharedModuleCache.VARIABLE] ?? String.empty;
      assert.deepEqual([path.dirname(path.dirname(copy)), await readFile(copy, "utf8")], [parent, "modules"]);
      assert.deepEqual([(await stat(copy)).mode & 0o222, ((await stat(shared)).mode & 0o200) > 0], [0, true]);
      await undoAsync();
      assert.deepEqual([environment, await readdir(parent)], [{ [SharedModuleCache.VARIABLE]: shared }, []]);
    }
    assert.deepEqual(reports, []);
  });

  it("fills the copy while it is named and can still be written, never the shared file, and reports what the filling could not do", async () => {
    await writeFile(shared, "modules");
    const environment: Record<string, string | undefined> = { [SharedModuleCache.VARIABLE]: shared };

    const undoAsync: () => Promise<void> = await SharedModuleCache.shareAsync(environment, async () => {
      await appendFile(environment[SharedModuleCache.VARIABLE] ?? String.empty, " and more");
      return ["pwsh was still slow in scan 5."];
    }, parent, report);

    const copy: string = environment[SharedModuleCache.VARIABLE] ?? String.empty;
    assert.deepEqual([await readFile(copy, "utf8"), await readFile(shared, "utf8"), (await stat(copy)).mode & 0o222], ["modules and more", "modules", 0]);
    assert.deepEqual(reports, ["PowerShell's module cache may lack modules, so its tests may be slow: pwsh was still slow in scan 5."]);
    await undoAsync();
  });

  it("names the shared file again and leaves no folder behind when the filling or the locking fails, and can be asked once more", async () => {
    await writeFile(shared, "modules");
    const environment: Record<string, string | undefined> = { [SharedModuleCache.VARIABLE]: shared };
    const failures: readonly (readonly [code: string, fillAsync: () => Promise<readonly string[]>])[] = [
      ["EIO", () => Promise.reject(failureOf("EIO", shared))],
      ["ENOENT", async () => {
        await rm(environment[SharedModuleCache.VARIABLE] ?? String.empty);
        return [];
      }]
    ];
    for (const [code, fillAsync] of failures) {
      const undoAsync: () => Promise<void> = await SharedModuleCache.shareAsync(environment, fillAsync, parent, report);

      // The tests run before the returned undoing, so the shared file must be named again already.
      assert.deepEqual([environment, await readdir(parent)], [{ [SharedModuleCache.VARIABLE]: shared }, []]);
      assert.deepEqual(reports.splice(0), [`The tests' PowerShells share the computer's module cache, since its copy could not be filled and locked (${code}).`]);
      await undoAsync();
      const undoNextAsync: () => Promise<void> = await SharedModuleCache.shareAsync(environment, fillNothingAsync, parent, report);
      assert.equal(await readFile(environment[SharedModuleCache.VARIABLE] ?? String.empty, "utf8"), "modules");
      await undoNextAsync();
      assert.deepEqual([environment, await readdir(parent), reports], [{ [SharedModuleCache.VARIABLE]: shared }, [], []]);
    }
  });

  it("changes nothing and says nothing when no file is shared", async () => {
    for (const environment of [{}, { [SharedModuleCache.VARIABLE]: String.empty }, { [SharedModuleCache.VARIABLE]: shared }]) {
      const before: Record<string, string | undefined> = { ...environment };

      const undoAsync: () => Promise<void> = await SharedModuleCache.shareAsync(environment, fillNothingAsync, parent, report);

      assert.deepEqual([environment, await readdir(parent)], [before, []]);
      await undoAsync();
      assert.deepEqual([environment, await readdir(parent)], [before, []]);
    }
    assert.deepEqual(reports, []);
  });

  it("copies the file once the PowerShell that saves it lets it go", async () => {
    await writeFile(shared, "modules");
    const environment: Record<string, string | undefined> = { [SharedModuleCache.VARIABLE]: shared };
    const pauses: Pauses = new Pauses();

    const undoAsync: () => Promise<void> = await SharedModuleCache.shareAsync(environment, fillNothingAsync, parent, report,
      (from, to) => pauses.count < 3 ? Promise.reject(failureOf("EBUSY", from)) : copyFile(from, to), pauses);

    assert.equal(await readFile(environment[SharedModuleCache.VARIABLE] ?? String.empty, "utf8"), "modules");
    assert.deepEqual([environment[SharedModuleCache.VARIABLE] === shared, pauses.count, pauses.isEnded, reports], [false, 3, true, []]);
    await undoAsync();
  });

  it("leaves the shared file named and no folder behind when the file stays locked or can't be read, and reports it without its path", async () => {
    for (const [code, tries] of [["EBUSY", SharedModuleCache.TRIES], ["EPERM", 1]] as const) {
      const environment: Record<string, string | undefined> = { [SharedModuleCache.VARIABLE]: shared };
      const pauses: Pauses = new Pauses();

      const undoAsync: () => Promise<void> = await SharedModuleCache.shareAsync(environment, fillNothingAsync, parent, report, t => Promise.reject(failureOf(code, t)), pauses);

      assert.deepEqual([environment, await readdir(parent), pauses.count, pauses.isEnded], [{ [SharedModuleCache.VARIABLE]: shared }, [], tries - 1, true]);
      await undoAsync();
      assert.deepEqual([environment, await readdir(parent)], [{ [SharedModuleCache.VARIABLE]: shared }, []]);
      assert.deepEqual(reports.splice(0), [`The tests' PowerShells share the computer's module cache, since it could not be copied (${code}).`]);
    }
  });

  it("keeps the tests' file in a shell's environment in place of another, in any case, and adds none", () => {
    const tests: Record<string, string> = { [SharedModuleCache.VARIABLE]: "copy" };

    assert.deepEqual(SharedModuleCache.keepIn({ PSMODULEANALYSISCACHEPATH: "registry", Path: "p" }, tests), { PSMODULEANALYSISCACHEPATH: "copy", Path: "p" });
    assert.deepEqual(SharedModuleCache.keepIn({ Path: "p" }, tests), { Path: "p" });
    assert.deepEqual(SharedModuleCache.keepIn({ [SharedModuleCache.VARIABLE]: "registry" }, {}), { [SharedModuleCache.VARIABLE]: "registry" });
  });
});

function failureOf(code: string, file: string): Error {
  return Object.assign(new Error(`${code}: ${file}`), { code });
}

function fillNothingAsync(): Promise<readonly string[]> {
  return Promise.resolve([]);
}
