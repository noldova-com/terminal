/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import path from "node:path";

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { describe, it } from "vitest";

import { ShellLocator } from "../../src/services/shell-locator.ts";
import { FakeCommandRunner } from "./fake-command-runner.fixture.ts";
import { FakeFileSystemReader } from "./fake-file-system-reader.fixture.ts";
import { ModuleCache } from "./module-cache.fixture.ts";

const WINDOWS_POWERSHELL: string = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const INSTALLED: string = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
const ON_PATH: string = "D:\\Tools\\pwsh.exe";
const NAME: string = path.parse(process.execPath).name;
const UNREACHED_LIMIT_MS: number = 60_000;

function locateAsync(files: readonly string[]): Promise<readonly string[]> {
  const fileSystem: FakeFileSystemReader = new FakeFileSystemReader();
  for (const file of files)
    fileSystem.files.set(file, String.empty);
  return ModuleCache.locateAsync(new ShellLocator("win32", "x64", { ProgramFiles: "C:\\Program Files", SystemRoot: "C:\\Windows", PATH: "D:\\Tools" }, null, fileSystem,
    new FakeCommandRunner(), new FakeModuleLog()));
}

function exitWith(...codes: readonly number[]): (scan: number) => readonly string[] {
  return scan => ["-e", `process.exit(${codes[scan - 1] ?? 99})`];
}

describe("ModuleCache", () => {
  it("takes the PowerShells the terminal picks, outside PATH, before one on PATH, and none that is absent", async () => {
    assert.deepEqual(await locateAsync([WINDOWS_POWERSHELL, INSTALLED]), [WINDOWS_POWERSHELL, INSTALLED]);
    assert.deepEqual(await locateAsync([ON_PATH, INSTALLED]), [INSTALLED]);
    assert.deepEqual(await locateAsync([ON_PATH]), [ON_PATH]);
    assert.deepEqual(await locateAsync([]), []);
  });

  it("scans until a scan is quick, and says when none was", async () => {
    const slow: number = ModuleCache.SLOW_EXIT_CODE;

    assert.deepEqual(await new ModuleCache(exitWith(slow, slow, 0), UNREACHED_LIMIT_MS).fillAsync([process.execPath]), []);
    assert.deepEqual(await new ModuleCache(exitWith(slow, slow, slow, slow, slow), UNREACHED_LIMIT_MS).fillAsync([process.execPath]),
      [`${NAME} was still slow in scan 5.`]);
  });

  it("starts one PowerShell after the other, and the next one only once the one before is quick", async () => {
    const scans: number[] = [];
    const cache: ModuleCache = new ModuleCache(scan => {
      scans.push(scan);
      return ["-e", `process.exit(${scans.length === 1 ? ModuleCache.SLOW_EXIT_CODE : 0})`];
    }, UNREACHED_LIMIT_MS);

    assert.deepEqual(await cache.fillAsync([process.execPath, process.execPath]), []);
    assert.deepEqual(scans, [1, 2, 1]);
  });

  it("goes on with one PowerShell when another fails or can't start, and names each without its folder", async () => {
    const missing: string = path.join(path.dirname(process.execPath), "private-folder", "missing.exe");

    const problems: readonly string[] = await new ModuleCache(exitWith(7), UNREACHED_LIMIT_MS).fillAsync([missing, process.execPath]);

    assert.deepEqual(problems, ["missing did not start for scan 1 (ENOENT).", `${NAME} ended scan 1 with 7.`]);
  });

  it("ends a PowerShell that never exits, and names it and the scan", async () => {
    const cache: ModuleCache = new ModuleCache(() => ["-e", "require('node:net').createServer().listen(0, '127.0.0.1')"], 500);

    assert.deepEqual(await cache.fillAsync([process.execPath]), [`${NAME} was ended in scan 1, which took longer than 500 ms.`]);
  });
});
