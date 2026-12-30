/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { access, constants } from "node:fs/promises";
import path from "node:path";

/** Where Git is. On a Mac `/usr/bin/git` only stands in for it and offers to install Apple's tools when they're missing, so it's never started. */
export class GitProgram {
  private static readonly macStandIn: string = "/usr/bin/git";
  private static readonly macFiles: readonly string[] = ["/Library/Developer/CommandLineTools/usr/bin/git", "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
    "/opt/homebrew/bin/git", "/usr/local/bin/git"];
  private static readonly linuxFiles: readonly string[] = ["/usr/bin/git", "/usr/local/bin/git", "/bin/git"];
  private static readonly windowsVariables: readonly string[] = ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"];

  public static async findAsync(platform: NodeJS.Platform, environment: Readonly<Record<string, string | undefined>>): Promise<string | null> {
    const isWindows: boolean = platform === "win32";
    const folders: readonly string[] = (environment["PATH"] ?? environment["Path"] ?? String.empty).split(path.delimiter).filter(t => path.isAbsolute(t));
    const known: readonly string[] = isWindows
      ? GitProgram.windowsVariables.flatMap(t => environment[t] ?? []).map(t => path.join(t, "Git", "cmd", "git.exe"))
      : platform === "darwin" ? GitProgram.macFiles : GitProgram.linuxFiles;
    for (const file of [...folders.map(t => path.join(t, isWindows ? "git.exe" : "git")), ...known])
      if ((platform !== "darwin" || file !== GitProgram.macStandIn) && await access(file, constants.X_OK).then(() => true, () => false))
        return file;
    return null;
  }
}
