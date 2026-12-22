/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../resources.ts";

export class PowerShellModules {
  private static readonly firstWords: ReadonlyMap<string, string> = new Map<string, string>([
    ["using", String.empty], ["param", "("], ["begin", "{"], ["process", "{"], ["end", "{"], ["dynamicparam", "{"]
  ]);

  public static loadBefore(command: string): string {
    return PowerShellModules.mustComeFirst(command) ? command : `${Resources.powerShellModuleLoad}${Resources.lineFeed}${command}`;
  }

  private static mustComeFirst(command: string): boolean {
    const start: number = PowerShellModules.skipBlank(command, 0);
    if (command.startsWith("[", start))
      return command.toLowerCase().includes("param", start);
    return [...PowerShellModules.firstWords].some(([word, next]) => command.slice(start, start + word.length).toLowerCase() === word
      && command.startsWith(next, PowerShellModules.skipBlank(command, start + word.length)));
  }

  private static skipBlank(command: string, from: number): number {
    let index: number = from;
    while (index < command.length)
      if (command.startsWith("<#", index))
        index = PowerShellModules.after(command, "#>", index + 2);
      else if (command.startsWith("#", index))
        index = PowerShellModules.after(command, Resources.lineFeed, index);
      else if (command.charAt(index).trim() === String.empty || command.startsWith("`", index))
        index++;
      else
        break;
    return index;
  }

  private static after(command: string, end: string, from: number): number {
    const found: number = command.indexOf(end, from);
    return found < 0 ? command.length : found + end.length;
  }
}
