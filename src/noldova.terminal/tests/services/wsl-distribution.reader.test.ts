/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { ProcessExit } from "@noldova/desktop.runtime";
import { describe, it } from "vitest";

import { CommandExitedException } from "../../src/exceptions/command-exited.exception.ts";
import { WslDistributionsUnreadableException } from "../../src/exceptions/wsl-distributions-unreadable.exception.ts";
import { Resources } from "../../src/resources.ts";
import { WslDistributionReader } from "../../src/services/wsl-distribution.reader.ts";
import { FakeCommandRunner } from "../fixtures/fake-command-runner.fixture.ts";

const POWERSHELL: string = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const UNREADABLE: string = "The shell list leaves out the WSL distributions, which could not be read.";

class WslListing {
  public static line(name: string, isDefault: boolean): string {
    return `${Buffer.from(name, "utf8").toString("base64")} ${isDefault ? "1" : "0"}`;
  }

  public static readAsync(output: string | Error): Promise<readonly string[]> {
    const runner: FakeCommandRunner = new FakeCommandRunner();
    runner.answers.set(POWERSHELL, output);
    return new WslDistributionReader(runner, "C:\\Windows").readAsync();
  }
}

describe("WslDistributionReader", () => {
  it("reads the distributions from the registry through Windows PowerShell, the default first", async () => {
    const runner: FakeCommandRunner = new FakeCommandRunner();
    runner.answers.set(POWERSHELL, [WslListing.line("docker-desktop", false), WslListing.line("Ubuntu", true), WslListing.line("Débian 日本", false), "End", String.empty]
      .join("\r\n"));

    assert.deepEqual(await new WslDistributionReader(runner, "C:\\Windows").readAsync(), ["Ubuntu", "docker-desktop", "Débian 日本"]);
    assert.deepEqual(runner.runs.map(t => [t.file, t.args.slice(0, 4), Buffer.from(t.args[4] ?? String.empty, "base64").toString("utf16le"), t.timeoutMilliseconds]),
      [[POWERSHELL, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand"], Resources.wslDistributionScript, 60_000]]);
  });

  it("reads no distributions without WSL", async () => {
    assert.deepEqual(await WslListing.readAsync("End\n"), []);
  });

  it("reads output that starts with a byte order mark", async () => {
    assert.deepEqual(await WslListing.readAsync(`﻿${WslListing.line("Ubuntu", true)}\nEnd\n`), ["Ubuntu"]);
  });

  it("refuses output it can't read", async () => {
    const valid: string = WslListing.line("Ubuntu", true);
    const outputs: readonly string[] = [valid, `${valid} extra\nEnd`, `${valid.replace(" 1", " 2")}\nEnd`, "VWJ1bnR1\nEnd", " 1\nEnd", "VWJ1bnR! 0\nEnd"];

    for (const output of outputs)
      await assert.rejects(WslListing.readAsync(output), (error: unknown) => error instanceof WslDistributionsUnreadableException &&
        error.message === UNREADABLE &&
        Object.isUndefined(error.cause));
  });

  it("reports Windows PowerShell's failure, keeping it as the cause", async () => {
    const exited: CommandExitedException = new CommandExitedException("powershell.exe", new ProcessExit(3, null));
    await assert.rejects(WslListing.readAsync(exited), (error: unknown) => error instanceof WslDistributionsUnreadableException &&
      error.message === UNREADABLE &&
      error.cause === exited);
  });

  it("passes on a failure of the run that isn't Windows PowerShell's", async () => {
    const failure: TypeError = new TypeError("broken");

    await assert.rejects(WslListing.readAsync(failure), failure);
  });
});
