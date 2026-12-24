/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, it, onTestFinished } from "vitest";

import type { ProgramCall } from "../../src/models/program-call.ts";
import { WslShellAdapter } from "../../src/services/wsl-shell-adapter.ts";

describe("WslShellAdapter", () => {
  it("reads a Linux path in the distribution's own file system, and a typed word that isn't a path as it is", () => {
    const adapter: WslShellAdapter = new WslShellAdapter("C:\\wsl.exe", "Ubuntu");

    assert.deepEqual([adapter.toLocalPath("/srv/App"), adapter.toLocalPath("src/a\\b")], ["\\\\wsl.localhost\\Ubuntu\\srv\\App", "src/a\\b"]);
  });

  it("gives no host path for a Linux path whose name holds a backslash, and skips such a PATH entry, rather than naming another folder", () => {
    const adapter: WslShellAdapter = new WslShellAdapter("C:\\wsl.exe", "Ubuntu");

    assert.deepEqual([adapter.toLocalPath("/srv/a\\b"), adapter.readSearchFolders("/usr/bin:/opt/a\\b:tools")],
      [null, ["\\\\wsl.localhost\\Ubuntu\\usr\\bin"]]);
  });

  it.skipIf(process.platform === "win32")("asks a real sh which names it finds nowhere, on the shell's PATH alone and among a folder's folders only when given one", async () => {
    const folder: string = await mkdtemp(path.join(tmpdir(), "noldova-wsl-missing-"));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    const programs: string = path.join(folder, "my programs");
    const work: string = path.join(folder, "my work");
    await mkdir(programs);
    await mkdir(path.join(work, "lib"), { recursive: true });
    await writeFile(path.join(work, "notes"), String.empty);
    await writeFile(path.join(programs, "mytool"), "#!/bin/sh\n", { mode: 0o755 });
    const run = (searchPath: string, folderPath: string | null): SpawnSyncReturns<string> => {
      const call: ProgramCall = new WslShellAdapter("wsl.exe", "Ubuntu").toMissingCall(["mytool", "gti-nowhere", "lib", "notes", "cd"], searchPath, folderPath);
      assert.deepEqual([call.file, ...call.args.slice(0, 3)], ["wsl.exe", "-d", "Ubuntu", "--exec"]);
      return spawnSync(call.args[3] ?? String.empty, call.args.slice(4), { encoding: "utf8" });
    };
    const searchPath: string = `${programs}:/usr/bin:/bin`;

    const answers: readonly SpawnSyncReturns<string>[] = [run(searchPath, null), run(searchPath, work), run(searchPath, "C:\\work"), run(String.empty, null), run(programs, null)];

    assert.deepEqual(answers.map(t => [t.status, t.stdout]), [[0, "1\n2\n3\n"], [0, "1\n3\n"], [0, "1\n2\n3\n"], [1, String.empty], [1, String.empty]]);
  });
});
