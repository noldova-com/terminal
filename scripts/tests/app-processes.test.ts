/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import "@noldova/context.core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AppProcesses } from "../services/app-processes.ts";

describe("AppProcesses", () => {
  let data: string;
  let file: string;
  let program: ChildProcess;

  beforeEach(async () => {
    data = await mkdtemp(path.join(tmpdir(), "app-processes-"));
    file = path.join(data, "discovery", "runtime.json");
    await mkdir(path.dirname(file));
    program = spawn(process.execPath, ["--eval", "process.stdin.resume()"], { stdio: ["pipe", "ignore", "ignore"] });
    await once(program, "spawn");
  });

  afterEach(async () => {
    program.kill();
    await rm(data, { recursive: true, force: true });
  });

  it("ends the runtime that the data folder names, though the app itself has ended", async () => {
    await writeFile(file, JSON.stringify({ processId: program.pid, executablePath: process.execPath }));
    const ended: Promise<unknown> = once(program, "exit");

    await AppProcesses.endAsync(null, data);
    await ended;

    expect(await AppProcesses.findRuntimeAsync(data)).toBeNull();
  });

  it("leaves a process alone that took the id of a runtime from before", async () => {
    await writeFile(file, JSON.stringify({ processId: program.pid, executablePath: process.execPath }));
    await utimes(file, 1, 1);

    await AppProcesses.endAsync(null, data);

    expect([program.exitCode, program.signalCode]).toEqual([null, null]);
  });

  it.each([["another program", path.join(tmpdir(), "another-program")], ["no program", undefined]])(
    "leaves a process alone and says so when it was there in time and the folder names %s", async (_what, executablePath) => {
      await writeFile(file, JSON.stringify({ processId: program.pid, executablePath }));

      await expect(AppProcesses.endAsync(null, data)).rejects.toThrow(`Process ${program.pid}, which the app's data folder names as its runtime, runs `);

      expect([program.exitCode, program.signalCode]).toEqual([null, null]);
    });

  it("finds no runtime where none is named", async () => {
    const missing: unknown = await AppProcesses.findRuntimeAsync(data);
    await writeFile(file, "{");
    const broken: unknown = await AppProcesses.findRuntimeAsync(data);
    await writeFile(file, "{}");

    expect([missing, broken, await AppProcesses.findRuntimeAsync(data)]).toEqual([null, null, null]);
  });
});
