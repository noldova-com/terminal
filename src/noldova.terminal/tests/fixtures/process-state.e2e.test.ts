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
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { Writable } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import { ProcessReading, ProcessState } from "./process-state.fixture.ts";

const WAIT_MS: number = 10_000;
const POLL_MS: number = 25;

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

  it("lists a process's children on Windows with Windows PowerShell's own Get-CimInstance, never a module's command of the same name", async context => {
    context.skip(process.platform !== "win32", "Only Windows reads children through Windows PowerShell.");
    const modules: string = await mkdtemp(join(tmpdir(), "noldova-terminal-process-state-"));
    const child: ChildProcess = spawn("ping", ["-n", "30", "127.0.0.1"], { stdio: "ignore", windowsHide: true });
    try {
      await mkdir(join(modules, "NoldovaDecoy"));
      await writeFile(join(modules, "NoldovaDecoy", "NoldovaDecoy.psd1"),
        "@{ RootModule = 'NoldovaDecoy.psm1'; ModuleVersion = '1.0'; FunctionsToExport = @('Get-CimInstance') }");
      await writeFile(join(modules, "NoldovaDecoy", "NoldovaDecoy.psm1"), "function Get-CimInstance { }");
      vi.stubEnv("PSModulePath", [modules, process.env["PSModulePath"] ?? String.empty].join(delimiter));

      expect(ProcessState.describe(process.pid)).toMatch(new RegExp(`, children (?:.*, )?${child.pid ?? 0} PING\\.EXE`, "iu"));
    }
    finally {
      child.kill();
      vi.unstubAllEnvs();
      await rm(modules, { force: true, recursive: true });
    }
  });
});
