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
  /** What names a shell's startup files or its history at a place of its own, and what would make the app start as something else. */
  private static readonly left: RegExp = /^(?:ELECTRON_RUN_AS_NODE|NODE_OPTIONS|HISTFILE|fish_history|ZDOTDIR|BASH_ENV|ENV|INPUTRC|VITEST.*)$/u;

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
    return process.platform !== "win32"
      ? { HOME: this.folder, XDG_CONFIG_HOME: this.settings, XDG_DATA_HOME: this.data, XDG_STATE_HOME: `${this.folder}-state`, XDG_CACHE_HOME: `${this.folder}-cache` }
      : { USERPROFILE: this.folder, APPDATA: path.join(this.folder, "AppData", "Roaming"), LOCALAPPDATA: path.join(this.folder, "AppData", "Local") };
  }

  /** `source`'s variables, but for all that would lead a program out of this home. */
  public environmentFrom(source: NodeJS.ProcessEnv): Record<string, string> {
    const own: Readonly<Record<string, string>> = this.environment;
    const environment: Record<string, string> = {};
    for (const [name, value] of Object.entries(source))
      // Windows takes a variable's name in any case, so one that differs only there would stand beside the own one.
      if (!Object.isUndefined(value) && !Object.keys(own).includes(name.toUpperCase()) && !OwnHome.left.test(name))
        environment[name] = value;
    return { ...environment, ...own };
  }

  /** The folders beside the home that a person can give a program for its settings and its data, as fish takes them. */
  private get settings(): string {
    return `${this.folder}-settings`;
  }

  private get data(): string {
    return `${this.folder}-data`;
  }

  /** The files a shell runs at its start. */
  public get profiles(): readonly string[] {
    return (process.platform === "win32" ? [["Documents", "WindowsPowerShell", "profile.ps1"], ["Documents", "PowerShell", "profile.ps1"]]
      : [[".zshenv"], [".zshrc"], [".bashrc"], [".bash_profile"], [".profile"], ["..", path.basename(this.settings), "fish", "config.fish"]])
      .map(t => path.join(this.folder, ...t));
  }

  /** The files a shell keeps its history in. */
  public get histories(): readonly string[] {
    return (process.platform === "win32" ? [["AppData", "Roaming", "Microsoft", "Windows", "PowerShell", "PSReadLine", "ConsoleHost_history.txt"]]
      : [[".zsh_history"], [".bash_history"]]).map(t => path.join(this.folder, ...t)).concat(process.platform === "win32" ? [] : [this.fishHistory]);
  }

  public get fishHistory(): string {
    return path.join(this.data, "fish", "fish_history");
  }
}
