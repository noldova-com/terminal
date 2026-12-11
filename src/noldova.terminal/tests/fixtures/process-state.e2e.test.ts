/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import { ProcessReading, ProcessState } from "./process-state.fixture.ts";

const WAIT_MS: number = 10_000;
const POLL_MS: number = 25;
const MODULE_PATH: string = "PSModulePath";

describe("ProcessState", () => {
  it("counts a zombie, which still answers a signal check, as ended, a running process as running, and one that is gone as ended", async context => {
    context.skip(process.platform === "win32", "Windows has no zombie processes and no sh to make one.");
    const parent: ChildProcess = spawn("sh", ["-c", "read line <&3 & echo $!; exec sleep 30 3<&-"], { stdio: ["ignore", "pipe", "ignore", "pipe"] });
    const exited: Promise<unknown[]> = once(parent, "exit");
    try {
      const output: NodeJS.ReadableStream | null = parent.stdout;
      const release: unknown = parent.stdio[3];
      if (Object.isUndefined(parent.pid) || Object.isNull(output) || !(release instanceof Writable))
        throw new Error("The shell did not start with its pipes.");
      const pid: number = parent.pid;
      const line: unknown = (await once(output, "data"))[0];
      if (!(line instanceof Buffer))
        throw new Error("The shell wrote no bytes.");
      const zombie: number = Number(line.toString().trim());
      await vi.waitFor(() => expect(ProcessState.commandOf(pid), `The shell ${pid} did not become sleep.`).toMatch(/sleep$/u), { timeout: WAIT_MS, interval: POLL_MS });
      expect(ProcessState.isRunning(zombie)).toBe(true);

      release.end("\n");

      await vi.waitFor(() => expect(ProcessState.isRunning(zombie), `The released child ${zombie} still counts as running.`).toBe(false),
        { timeout: WAIT_MS, interval: POLL_MS });

      expect(() => process.kill(zombie, 0)).not.toThrow();
      expect(ProcessState.isRunning(pid)).toBe(true);
      parent.kill("SIGKILL");
      await exited;
      expect(ProcessState.isRunning(pid)).toBe(false);
    }
    finally {
      parent.kill("SIGKILL");
    }
  });

  it("reads a process's children on Windows with Windows PowerShell's own modules only, not a module folder the caller puts first", async context => {
    context.skip(process.platform !== "win32", "Only Windows reads children through Windows PowerShell.");
    const folder: string = mkdtempSync(join(tmpdir(), "process-state-"));
    const inherited: string | undefined = process.env[MODULE_PATH];
    const child: ChildProcess = spawn("ping.exe", ["-n", "30", "127.0.0.1"], { stdio: "ignore", windowsHide: true });
    try {
      if (Object.isUndefined(child.pid))
        throw new Error("ping.exe did not start.");
      const pid: number = child.pid;
      mkdirSync(join(folder, "Shadow"));
      writeFileSync(join(folder, "Shadow", "Shadow.psm1"), "function Get-CimInstance { '1 SHADOW.EXE' }\nExport-ModuleMember -Function Get-CimInstance\n");
      process.env[MODULE_PATH] = Object.isUndefined(inherited) ? folder : `${folder};${inherited}`;

      await vi.waitFor(() => expect(ProcessState.describe(process.pid)).toMatch(new RegExp(`, children (?:.*, )?${pid} PING\\.EXE`, "iu")),
        { timeout: WAIT_MS, interval: POLL_MS });

      expect(ProcessState.describe(process.pid)).not.toContain("SHADOW");
    }
    finally {
      if (Object.isUndefined(inherited))
        delete process.env[MODULE_PATH];
      else
        process.env[MODULE_PATH] = inherited;
      child.kill();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("describes a process whose state can't be read as unreadable, with the reason, rather than throwing", () => {
    expect([
      ProcessState.describe(7, (): ProcessReading | null => {
        throw new Error("ps could not start.");
      }),
      ProcessState.describe(7, () => null),
      ProcessState.describe(7, () => new ProcessReading("0:01", [])),
      ProcessState.describe(7, () => new ProcessReading("0:02", ["8 sleep", "9 cat"]))
    ])
      .toEqual([
        "process 7: unreadable, ps could not start.",
        "process 7: ended",
        "process 7: running, CPU time 0:01, children none",
        "process 7: running, CPU time 0:02, children 8 sleep, 9 cat"
      ]);
  });
});
