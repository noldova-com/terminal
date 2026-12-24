/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";

import { describe, expect, it } from "vitest";

import { PowerShellProcesses } from "./power-shell-processes.fixture.ts";

const IS_WINDOWS: boolean = process.platform === "win32";
const NOT_FOUND: string = "ENOENT";

describe("PowerShellProcesses", () => {
  it("names a running PowerShell with its parent, CPU time and age, and leaves it out once it ended", async context => {
    const image: string = IS_WINDOWS ? "powershell.exe" : "pwsh";
    const child: ChildProcess = spawn(image, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "[Console]::Out.WriteLine('ready'); [Console]::In.ReadLine()"],
      { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const closed: Promise<unknown> = once(child, "close").catch((error: unknown) => error);
    if (Object.isUndefined(child.pid)) {
      expect(await closed).toMatchObject({ code: NOT_FOUND });
      return context.skip("No PowerShell is installed.");
    }
    const row: string = `${image} ${child.pid}, parent ${process.pid}, `;
    try {
      await once(child.stdout ?? child, "data");

      expect(PowerShellProcesses.describe()).toMatch(new RegExp(`^PowerShell processes: .*${RegExp.escape(row)}CPU time [\\d:.-]+, age [\\d:.-]+(?: s)?[;.]`, "u"));
    }
    finally {
      child.stdin?.end("\n");
      await closed;
    }
    expect(PowerShellProcesses.describe()).not.toContain(row);
  });
});
