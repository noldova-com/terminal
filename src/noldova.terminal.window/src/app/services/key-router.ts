/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Resources } from "../../resources.ts";

export class KeyRouter {
  private readonly isMac: boolean;
  private readonly isWindows: boolean;
  private windowCommands: ReadonlySet<string> = new Set<string>();

  public constructor(isMac: boolean, isWindows: boolean) {
    this.isMac = isMac;
    this.isWindows = isWindows;
  }

  public isUndo(event: KeyboardEvent, isLineEmpty: boolean): boolean {
    const isModified: boolean = this.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey && isLineEmpty;
    return isModified && event.type === Resources.keyDownEvent && !event.altKey && !event.shiftKey && event.key.toLowerCase() === Resources.undoKey;
  }

  public isNewestBadge(event: KeyboardEvent): boolean {
    const isModified: boolean = this.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    return isModified && event.type === Resources.keyDownEvent && !event.altKey && event.shiftKey === this.isMac && event.key === Resources.olderBadgeKey;
  }

  public leaveToWindow(commands: readonly string[]): void {
    this.windowCommands = new Set<string>(commands);
  }

  public isForShell(event: KeyboardEvent, hasSelection: boolean, windowCommand: string | null, leavesEscape: boolean = false): boolean {
    if (!Object.isNull(windowCommand) &&
      (windowCommand.startsWith(Resources.commandPrefix) ||
        Resources.desktopShellCommands.has(windowCommand) ||
        this.windowCommands.has(windowCommand)))
      return false;
    if (leavesEscape && event.key === Resources.escapeKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey)
      return false;
    if (this.isMac)
      return !event.metaKey;
    if (event.ctrlKey && event.shiftKey)
      return false;
    if (this.isWindows && event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === Resources.pasteKey)
      return false;
    return !(this.isWindows && hasSelection && event.ctrlKey && !event.altKey && event.key.toLowerCase() === Resources.copyKey);
  }

  public isCopy(event: KeyboardEvent, hasSelection: boolean): boolean {
    if (event.key.toLowerCase() !== Resources.copyKey || event.altKey)
      return false;
    if (this.isMac)
      return event.metaKey && !event.ctrlKey && !event.shiftKey;
    return event.ctrlKey && (event.shiftKey || (this.isWindows && hasSelection));
  }
}
