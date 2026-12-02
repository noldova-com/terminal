/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, it } from "vitest";

import { Resources } from "../../src/resources.ts";

describe.skipIf(process.platform === "win32")("WSL start script", () => {
  let folder: string = "";

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "noldova-wsl-start-"));
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it("prints the note itself before a login shell without the bash or zsh scripts starts", () => {
    const result: SpawnSyncReturns<string> = spawnSync("/bin/sh", ["-c", Resources.shellIntegrationWslStart], {
      encoding: "utf8",
      input: "",
      timeout: 20_000,
      env: { PATH: process.env["PATH"] ?? "", HOME: folder, SHELL: "/bin/sh", NOLDOVA_TERMINAL_FOLDER: folder, NOLDOVA_TERMINAL_NOTE: "Run login." }
    });

    assert.deepEqual([result.error, result.stdout.startsWith("Run login.")], [undefined, true]);
  });
});
