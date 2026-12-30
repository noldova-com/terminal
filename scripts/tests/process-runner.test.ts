/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from "node:path";

import { describe, expect, it } from "vitest";

import { ProcessRunner } from "../services/process-runner.ts";

describe("ProcessRunner", () => {
  it("runs a program with the environment it's given, and with this process's own when given none", async () => {
    const script: string = path.join(import.meta.dirname, "fixtures", "environment-exit.ts");
    const runner: ProcessRunner = new ProcessRunner();

    const given: number = await runner.runAsync(process.execPath, [script], import.meta.dirname, { ...process.env, NOLDOVA_RUNNER_PROBE: "passed" });
    const inherited: number = await runner.runAsync(process.execPath, [script], import.meta.dirname);

    expect([given, inherited]).toEqual([7, 3]);
  });
});
