/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { IgnoreRules } from "./ignore-rules.ts";

export class UndoFolders {
  private static readonly parentFolder: string = "..";
  private static readonly hiddenPrefix: string = ".";
  private static readonly minimumDepth: number = 2;
  private static readonly homeTrees: ReadonlySet<string> = new Set<string>(["Applications", "Library", "Movies", "Music", "Pictures"]);
  private static readonly homeFolders: ReadonlySet<string> = new Set<string>(["Desktop", "Documents", "Downloads", "Public"]);
  private static readonly macPlatform: string = "darwin";
  private static readonly windowsPlatform: string = "win32";
  private static readonly temporaryTree: string = "/private/var/folders";
  private static readonly systemTrees: readonly string[] = ["/Applications", "/Library", "/System", "/Volumes", "/bin", "/cores", "/dev", "/etc", "/opt", "/sbin",
    "/usr", "/private/etc", "/private/var"];
  private static readonly linuxTrees: readonly string[] = ["/bin", "/boot", "/dev", "/etc", "/home", "/lib", "/lib32", "/lib64", "/libx32", "/lost+found", "/opt", "/proc", "/root", "/run",
    "/sbin", "/snap", "/sys", "/usr", "/var"];
  private static readonly linuxTemporaryFolder: string = "/tmp";
  private static readonly windowsVariables: readonly string[] = ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData", "APPDATA", "LOCALAPPDATA"];
  // The folder every person shares, beside their own ones.
  private static readonly windowsPublicVariable: string = "PUBLIC";
  private static readonly windowsDriveTrees: ReadonlySet<string> = new Set<string>(["$recycle.bin", "system volume information"]);
  private static readonly otherHomeTrees: ReadonlySet<string> = new Set<string>(["AppData", "Videos", "snap"]);

  private readonly homeFolder: string;
  private readonly platform: string;
  private readonly otherTrees: readonly string[];

  /** The environment names Windows' own folders. */
  public constructor(homeFolder: string, platform: string, environment: Readonly<Record<string, string | undefined>>) {
    this.homeFolder = homeFolder;
    this.platform = platform;
    this.otherTrees = (platform === UndoFolders.windowsPlatform ? UndoFolders.windowsTreesOf(environment) : UndoFolders.linuxTrees).map(t => UndoFolders.realOf(path.resolve(t)));
  }

  public keeps(folder: string): boolean {
    const real: string = UndoFolders.realOf(path.resolve(folder));
    const home: string = UndoFolders.realOf(path.resolve(this.homeFolder));
    if (path.parse(real).root === real || UndoFolders.isIn(home, real) || real.split(path.sep).some(t => IgnoreRules.alwaysSkipped.has(t))
      || !UndoFolders.isOnOneDisk(real, home))
      return false;
    if (this.platform !== UndoFolders.macPlatform)
      return this.keepsElsewhere(real, home);
    if (UndoFolders.isIn(real, home))
      return UndoFolders.keepsInHome(path.relative(home, real).split(path.sep));
    return UndoFolders.keepsOutsideHome(real);
  }

  /** On Windows and Linux. The home comes before the system's folders, since it can be inside one, and the temporary folder before the home, since Windows has it there. */
  private keepsElsewhere(real: string, home: string): boolean {
    const temporary: string = UndoFolders.realOf(path.resolve(tmpdir()));
    const isInHome: boolean = UndoFolders.isIn(real, home);
    if (UndoFolders.isIn(real, temporary) && (!isInHome || UndoFolders.isIn(temporary, home)))
      return real !== temporary;
    if (isInHome) {
      const parts: readonly string[] = path.relative(home, real).split(path.sep);
      return UndoFolders.keepsInHome(parts) && !UndoFolders.otherHomeTrees.has(parts[0]!);
    }
    if (this.platform === UndoFolders.windowsPlatform && UndoFolders.windowsDriveTrees.has(path.relative(path.parse(real).root, real).split(path.sep)[0]!.toLowerCase()))
      return false;
    return real !== UndoFolders.linuxTemporaryFolder && !this.otherTrees.some(t => UndoFolders.isIn(real, t));
  }

  private static windowsTreesOf(environment: Readonly<Record<string, string | undefined>>): readonly string[] {
    // Windows finds a variable in any case, and a program can hand them on in capitals, as Git Bash does.
    const values: ReadonlyMap<string, string | undefined> = new Map<string, string | undefined>(Object.entries(environment).map(([name, value]) => [name.toUpperCase(), value]));
    const shared: string | undefined = values.get(UndoFolders.windowsPublicVariable);
    return [...UndoFolders.windowsVariables.map(t => values.get(t.toUpperCase())), Object.isUndefined(shared) ? shared : path.dirname(shared)]
      .filter((t): t is string => !Object.isUndefined(t) && path.isAbsolute(t) && path.parse(t).root !== t);
  }

  private static keepsInHome(parts: readonly string[]): boolean {
    const first: string = parts[0] ?? "";
    return !first.startsWith(UndoFolders.hiddenPrefix) && !UndoFolders.homeTrees.has(first) && (parts.length > 1 || !UndoFolders.homeFolders.has(first));
  }

  private static keepsOutsideHome(real: string): boolean {
    if (UndoFolders.isIn(real, UndoFolders.temporaryTree))
      return real !== UndoFolders.temporaryTree;
    return real.split(path.sep).length > UndoFolders.minimumDepth && real !== "/private/tmp" && !UndoFolders.systemTrees.some(t => UndoFolders.isIn(real, t));
  }

  private static isIn(inner: string, outer: string): boolean {
    const relative: string = path.relative(outer, inner);
    return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== UndoFolders.parentFolder;
  }

  private static isOnOneDisk(first: string, second: string): boolean {
    const [one, other]: readonly (number | undefined)[] = [UndoFolders.diskOf(first), UndoFolders.diskOf(second)];
    return !Object.isUndefined(one) && one === other;
  }

  /** The disk of a folder that is gone is that of the nearest one left. Gives undefined for a folder that this user may not look at. */
  private static diskOf(folder: string): number | undefined {
    try {
      return statSync(folder, { throwIfNoEntry: false })?.dev ?? (path.dirname(folder) === folder ? undefined : UndoFolders.diskOf(path.dirname(folder)));
    }
    catch {
      return undefined;
    }
  }

  private static realOf(location: string): string {
    try {
      return realpathSync.native(location);
    }
    catch {
      const parent: string = path.dirname(location);
      return parent === location ? location : path.join(UndoFolders.realOf(parent), path.basename(location));
    }
  }
}
