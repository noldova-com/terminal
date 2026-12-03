/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFileSync } from "node:fs";

export class ProcessState {
  private static readonly readMilliseconds: number = 10_000;

  public static describe(pid: number): string {
    if (!ProcessState.isRunning(pid))
      return `process ${pid}: ended`;
    const [cpu, children]: readonly [string, readonly string[]] = process.platform === "win32" ? ProcessState.readOnWindows(pid) : ProcessState.readOnPosix(pid);
    return `process ${pid}: running, CPU time ${cpu}, children ${children.length === 0 ? "none" : children.join(", ")}`;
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

  private static readOnPosix(pid: number): readonly [string, readonly string[]] {
    const cpu: string | null = ProcessState.read("ps", ["-o", "time=", "-p", String(pid)]);
    const table: string | null = ProcessState.read("ps", ["-A", "-o", "pid=,ppid=,comm="]);
    const children: readonly string[] = Object.isNull(table) ? ["unreadable"] : table.split("\n")
      .map(t => t.trim().split(/\s+/u))
      .filter(t => t[1] === String(pid))
      .map(t => [t[0] ?? "", ...t.slice(2)].join(" "));
    const time: string = cpu?.trim() ?? "";
    return [time === "" ? "unreadable" : time, children];
  }

  private static readOnWindows(pid: number): readonly [string, readonly string[]] {
    const row: string | null = ProcessState.read("tasklist.exe", ["/v", "/fo", "csv", "/nh", "/fi", `PID eq ${pid}`]);
    const cpu: string = [...(row ?? "").matchAll(/"([^"]*)"/gu)].map(t => t[1] ?? "")[7] ?? "unreadable";
    const listed: string | null = ProcessState.read("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
      `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.Name }`]);
    return [cpu, Object.isNull(listed) ? ["unreadable"] : listed.split(/\r?\n/u).map(t => t.trim()).filter(t => t !== "")];
  }

  private static read(file: string, args: readonly string[]): string | null {
    const result: SpawnSyncReturns<string> = spawnSync(file, args, { encoding: "utf8", timeout: ProcessState.readMilliseconds, windowsHide: true });
    return Object.isUndefined(result.error) && result.status === 0 ? result.stdout : null;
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
    const result: SpawnSyncReturns<string> = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" });
    const state: string = result.stdout.trim();
    return state !== "" && !state.startsWith("Z");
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
