/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type IWindowsProcessApi, WindowsProcessApi } from "@noldova/desktop.runtime";

import { ProcessState } from "./process-state.fixture.ts";

export class PowerShellProcesses {
  private static readonly WINDOWS_IMAGES: readonly string[] = ["powershell.exe", "pwsh.exe"];
  private static readonly POSIX_ROW: RegExp = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+-?(?:.*\/)?pwsh$/gmu;
  private static readonly QUERY_LIMITED_INFORMATION: number = 0x1000;
  private static readonly UNITS_PER_MILLISECOND: bigint = 10_000n;
  private static readonly EPOCH_MILLISECONDS: number = 11_644_473_600_000;

  public static describe(): string {
    let rows: readonly string[];
    try {
      rows = process.platform === "win32" ? PowerShellProcesses.listOnWindows(WindowsProcessApi.create()) : PowerShellProcesses.listOnPosix();
    }
    catch (error) {
      return `PowerShell processes: unreadable, ${error instanceof Error ? error.message : String(error)}.`;
    }
    return `PowerShell processes: ${rows.length === 0 ? "none" : rows.join("; ")}.`;
  }

  private static listOnPosix(): readonly string[] {
    const table: string | null = ProcessState.read("ps", ["-A", "-o", "pid=,ppid=,etime=,time=,comm="]);
    if (Object.isNull(table))
      throw new Error("ps gave no answer");
    return [...table.matchAll(PowerShellProcesses.POSIX_ROW)].map(t => PowerShellProcesses.rowOf("pwsh", t[1], t[2], t[4], t[3]));
  }

  private static listOnWindows(api: IWindowsProcessApi): readonly string[] {
    const parents: ReadonlyMap<number, number> = new Map<number, number>(api.listProcesses());
    return PowerShellProcesses.WINDOWS_IMAGES.flatMap(image => {
      const table: string | null = ProcessState.read("tasklist.exe", ["/v", "/fo", "csv", "/nh", "/fi", `IMAGENAME eq ${image}`]);
      if (Object.isNull(table))
        return [`${image} unreadable, tasklist.exe gave no answer`];
      return table
        .split(/\r?\n/u)
        .map(t => [...t.matchAll(/"([^"]*)"/gu)].map(m => m[1] ?? String.empty))
        .filter(t => t.length > 7)
        .map(t => PowerShellProcesses.rowOf(image, t[1], parents.get(Number(t[1]))?.toString(), t[7], PowerShellProcesses.ageOf(api, Number(t[1]))));
    });
  }

  private static ageOf(api: IWindowsProcessApi, pid: number): string | undefined {
    const handle: bigint | number = api.openProcess(pid, PowerShellProcesses.QUERY_LIMITED_INFORMATION);
    if (Object.isNumber(handle))
      return undefined;
    try {
      const created: bigint | null = api.readCreationTime(handle);
      if (Object.isNull(created))
        return undefined;
      const started: number = Number(created / PowerShellProcesses.UNITS_PER_MILLISECOND) - PowerShellProcesses.EPOCH_MILLISECONDS;
      return `${((Date.now() - started) / 1_000).toFixed(1)} s`;
    }
    finally {
      api.closeHandle(handle);
    }
  }

  private static rowOf(image: string, pid: string | undefined, parent: string | undefined, cpuTime: string | undefined, age: string | undefined): string {
    return `${image} ${pid ?? "unknown"}, parent ${parent ?? "unknown"}, CPU time ${cpuTime ?? "unknown"}, age ${age ?? "unknown"}`;
  }
}
