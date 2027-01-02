/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalSize } from "@noldova/terminal.protocol";

import { ClearPlace } from "./clear-place.ts";

export class SavedTerminal {
  public readonly sessionId: string;
  public readonly shellId: string;
  public readonly folder: string;
  public readonly isPanelTerminal: boolean;
  public readonly owner: string | null;
  public readonly opensTab: boolean;
  public readonly name: string | null;
  public readonly isFolderReported: boolean;
  /** The size it had when its last run ended, or null before the first one has. */
  public readonly size: TerminalSize | null;
  /** The key of the window it belongs to, or null for one an earlier version kept. */
  public readonly windowKey: string | null;
  /** Up to here it was cleared. */
  public readonly clearedUpTo: ClearPlace;
  /** The record of the shell it showed last, or null for none. */
  public readonly shownShell: string | null;

  public constructor(sessionId: string, shellId: string, folder: string, isPanelTerminal: boolean, owner: string | null = null,
    opensTab: boolean = true, name: string | null = null, isFolderReported: boolean = false, size: TerminalSize | null = null,
    windowKey: string | null = null, clearedUpTo: ClearPlace = new ClearPlace(0, 0), shownShell: string | null = null) {
    this.sessionId = sessionId;
    this.shellId = shellId;
    this.folder = folder;
    this.isPanelTerminal = isPanelTerminal;
    this.owner = owner;
    this.opensTab = opensTab;
    this.name = name;
    this.isFolderReported = isFolderReported;
    this.size = size;
    this.windowKey = windowKey;
    this.clearedUpTo = clearedUpTo;
    this.shownShell = shownShell;
  }
}
