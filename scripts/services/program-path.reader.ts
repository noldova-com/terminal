/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { readlink, realpath } from "node:fs/promises";
import path from "node:path";

import "@noldova/context.core";

import { AppResources } from "../app.resources.ts";
import type { ProcessResult } from "../models/process-result.ts";
import { Resources } from "../resources.ts";
import { ProcessRunner } from "./process-runner.ts";

/** Reads which program a process runs. */
export class ProgramPathReader {
  /** The program's file, or null when the process is gone or the system doesn't tell. */
  public static async readAsync(processId: number): Promise<string | null> {
    if (process.platform === "linux")
      return await readlink(path.join(AppResources.linuxProcesses, String(processId), AppResources.linuxProgramLink)).catch(() => null);
    const lines: readonly string[] = process.platform === Resources.windowsPlatform
      ? await ProgramPathReader.runAsync(AppResources.windowsProgram, [...AppResources.windowsProgramArguments, AppResources.formatWindowsProgramQuery(processId)])
      // The program itself is the first of the files whose code the process has open.
      : (await ProgramPathReader.runAsync(AppResources.openFilesProgram, [...AppResources.openProgramArguments, String(processId)]))
        .filter(t => t.startsWith(AppResources.openFileMark)).map(t => t.slice(AppResources.openFileMark.length));
    return lines[0] ?? null;
  }

  /** Whether both name one file, whatever links their paths go through. */
  public static async isSameAsync(program: string | null, expected: unknown): Promise<boolean> {
    if (Object.isNull(program) || !Object.isString(expected))
      return false;
    const [one, other]: readonly string[] = await Promise.all([program, expected].map(async t => await realpath(t).catch(() => t)));
    return process.platform === Resources.windowsPlatform ? one?.toLowerCase() === other?.toLowerCase() : one === other;
  }

  private static async runAsync(program: string, parameters: readonly string[]): Promise<readonly string[]> {
    const result: ProcessResult = await new ProcessRunner().captureAsync(program, parameters, path.parse(process.execPath).root, AppResources.programLimit);
    return result.output.split(/\r?\n/u).filter(t => t.length > 0);
  }
}
