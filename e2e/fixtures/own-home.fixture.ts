/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { mkdir } from "node:fs/promises";
import path from "node:path";

/** A home folder that stands in for the person's, with all a shell reads at its start and writes its history to. */
export class OwnHome {
  public readonly folder: string;

  private constructor(folder: string) {
    this.folder = folder;
  }

  public static async createAsync(folder: string): Promise<OwnHome> {
    const home: OwnHome = new OwnHome(folder);
    await mkdir(folder, { recursive: true });
    // Windows names no folder for a person's documents or settings that isn't there.
    if (process.platform === "win32")
      for (const own of [["Documents"], ["AppData", "Roaming"], ["AppData", "Local", "Temp"]])
        await mkdir(path.join(folder, ...own), { recursive: true });
    return home;
  }

  /** The variables that make a program take this home, and on Windows PowerShell its profiles and its history from here. */
  public get environment(): Readonly<Record<string, string>> {
    return process.platform !== "win32" ? { HOME: this.folder }
      : { USERPROFILE: this.folder, APPDATA: path.join(this.folder, "AppData", "Roaming"), LOCALAPPDATA: path.join(this.folder, "AppData", "Local") };
  }

  /** The files a shell runs at its start. */
  public get profiles(): readonly string[] {
    return (process.platform === "win32" ? [["Documents", "WindowsPowerShell", "profile.ps1"], ["Documents", "PowerShell", "profile.ps1"]]
      : [[".zshenv"], [".zshrc"], [".bashrc"], [".bash_profile"], [".profile"]]).map(t => path.join(this.folder, ...t));
  }

  /** The files a shell keeps its history in. */
  public get histories(): readonly string[] {
    return (process.platform === "win32" ? [["AppData", "Roaming", "Microsoft", "Windows", "PowerShell", "PSReadLine", "ConsoleHost_history.txt"]]
      : [[".zsh_history"], [".bash_history"]]).map(t => path.join(this.folder, ...t));
  }
}
