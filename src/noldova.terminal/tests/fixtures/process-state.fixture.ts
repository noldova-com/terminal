/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { execFileSync, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFileSync } from "node:fs";

export class ProcessReading {
  public readonly cpuTime: string;
  public readonly children: readonly string[];

  public constructor(cpuTime: string, children: readonly string[]) {
    this.cpuTime = cpuTime;
    this.children = children;
  }
}

export class CommandOutput {
  public readonly text: string | null;
  public readonly problem: string;

  public constructor(text: string | null, problem: string) {
    this.text = text;
    this.problem = problem;
  }
}

export class ProcessState {
  private static readonly readMilliseconds: number = 10_000;

  public static describe(pid: number, inspect: (pid: number) => ProcessReading | null = ProcessState.inspect): string {
    let reading: ProcessReading | null;
    try {
      reading = inspect(pid);
    }
    catch (error) {
      return `process ${pid}: unreadable, ${error instanceof Error ? error.message : String(error)}`;
    }
    if (Object.isNull(reading))
      return `process ${pid}: ended`;
    return `process ${pid}: running, CPU time ${reading.cpuTime}, children ${reading.children.length === 0 ? "none" : reading.children.join(", ")}`;
  }

  public static inspect(pid: number): ProcessReading | null {
    if (!ProcessState.isRunning(pid))
      return null;
    return process.platform === "win32" ? ProcessState.readOnWindows(pid) : ProcessState.readOnPosix(pid);
  }

  public static commandOf(pid: number): string {
    return execFileSync("ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8", timeout: ProcessState.readMilliseconds }).trim();
  }

  public static isRunning(pid: number): boolean {
    switch (process.platform) {
      case "linux":
        return ProcessState.isRunningOnLinux(pid);
      case "darwin":
        return ProcessState.isRunningOnMac(pid);
      default:
        return ProcessState.answersSignal(pid);
    }
  }

  private static readOnPosix(pid: number): ProcessReading {
    const cpu: string | null = ProcessState.read("ps", ["-o", "time=", "-p", String(pid)]);
    const table: string | null = ProcessState.read("ps", ["-A", "-o", "pid=,ppid=,comm="]);
    const children: readonly string[] = Object.isNull(table) ? ["unreadable"] : table.split("\n")
      .map(t => t.trim().split(/\s+/u))
      .filter(t => t[1] === String(pid))
      .map(t => [t[0] ?? String.empty, ...t.slice(2)].join(" "));
    const time: string = cpu?.trim() ?? String.empty;
    return new ProcessReading(time === String.empty ? "unreadable" : time, children);
  }

  private static readOnWindows(pid: number): ProcessReading {
    const row: string | null = ProcessState.read("tasklist.exe", ["/v", "/fo", "csv", "/nh", "/fi", `PID eq ${pid}`]);
    const cpu: string = [...(row ?? String.empty).matchAll(/"([^"]*)"/gu)].map(t => t[1] ?? String.empty)[7] ?? "unreadable";
    const listed: CommandOutput = ProcessState.run("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
      `Import-Module -Name CimCmdlets; Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.Name }`]);
    return new ProcessReading(cpu, Object.isNull(listed.text) ? [`unreadable, ${listed.problem}`] : listed.text.split(/\r?\n/u).map(t => t.trim()).filter(t => t !== String.empty));
  }

  private static read(file: string, args: readonly string[]): string | null {
    return ProcessState.run(file, args).text;
  }

  private static run(file: string, args: readonly string[]): CommandOutput {
    const result: SpawnSyncReturns<string> = spawnSync(file, args, { encoding: "utf8", timeout: ProcessState.readMilliseconds, windowsHide: true });
    if (!Object.isUndefined(result.error))
      return new CommandOutput(null, "code" in result.error && result.error.code === "ETIMEDOUT"
        ? `${file} took over ${ProcessState.readMilliseconds} ms`
        : `${file} could not run: ${result.error.message}`);
    if (result.status !== 0)
      return new CommandOutput(null, `${file} ended with ${result.status ?? result.signal ?? "no status"}: ${result.stderr.trim().split("\n").at(-1) ?? String.empty}`);
    return new CommandOutput(result.stdout, String.empty);
  }

  private static isRunningOnLinux(pid: number): boolean {
    let stat: string;
    try {
      stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    }
    catch (error) {
      if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ESRCH"))
        return false;
      throw error;
    }
    const state: string | undefined = stat.slice(stat.lastIndexOf(")") + 1).trim()[0];
    return state !== "Z" && state !== "X";
  }

  private static isRunningOnMac(pid: number): boolean {
    const result: SpawnSyncReturns<string> = spawnSync("ps", ["-o", "stat=", "-p", String(pid)],
      { encoding: "utf8", timeout: ProcessState.readMilliseconds, windowsHide: true });
    if (!Object.isUndefined(result.error))
      throw result.error;
    const state: string = result.stdout.trim();
    return state !== String.empty && !state.startsWith("Z");
  }

  private static answersSignal(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    }
    catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ESRCH")
        return false;
      throw error;
    }
  }
}
