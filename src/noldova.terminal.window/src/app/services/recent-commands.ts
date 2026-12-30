/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { signal, type WritableSignal } from "@angular/core";
import { JsonReader, type JsonValue } from "@noldova/context.json";
import { MenuRowContribution } from "@noldova/desktop.window";
import type { TerminalCommandRecorded } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";

type RecentEntry = [TerminalCommandRecorded, (recorded: TerminalCommandRecorded, focusesUndo: boolean) => void];

export class RecentCommands {
  private static readonly entries: Map<string, RecentEntry> = new Map<string, RecentEntry>();
  private static readonly version: WritableSignal<number> = signal<number>(0);

  public static add(recorded: TerminalCommandRecorded, open: (recorded: TerminalCommandRecorded, focusesUndo: boolean) => void): () => void {
    const entry: RecentEntry = [recorded, open];
    RecentCommands.entries.set(recorded.entryId, entry);
    for (const oldest of [...RecentCommands.entries.keys()].slice(0, -Resources.maximumRecentCommands))
      RecentCommands.entries.delete(oldest);
    RecentCommands.version.update(t => t + 1);
    return () => {
      if (RecentCommands.entries.get(recorded.entryId) !== entry)
        return;
      RecentCommands.entries.delete(recorded.entryId);
      RecentCommands.version.update(t => t + 1);
    };
  }

  public static open(commandArguments: JsonValue): boolean {
    const entryId: string | null = RecentCommands.entryIdOf(commandArguments);
    const entry: RecentEntry | undefined = Object.isNull(entryId) ? undefined : RecentCommands.entries.get(entryId);
    if (Object.isUndefined(entry))
      return false;
    entry[1](entry[0], false);
    return true;
  }

  public static canUndo(): boolean {
    return !Object.isNull(RecentCommands.newestUndoable());
  }

  public static undo(): boolean {
    const newest: RecentEntry | null = RecentCommands.newestUndoable();
    if (Object.isNull(newest))
      return false;
    newest[1](newest[0], true);
    return true;
  }

  public static has(commandArguments: JsonValue): boolean {
    const entryId: string | null = RecentCommands.entryIdOf(commandArguments);
    return !Object.isNull(entryId) && RecentCommands.entries.has(entryId);
  }

  public static rows(): readonly MenuRowContribution[] {
    RecentCommands.version();
    return [...RecentCommands.entries.values()].reverse().map(([recorded]) => new MenuRowContribution(Resources.recentChangesCommand,
      { [Resources.entryIdArgument]: recorded.entryId }, Resources.formatRecentRow(recorded.command, RecentCommands.stateOf(recorded))));
  }

  private static newestUndoable(): RecentEntry | null {
    const newest: RecentEntry | undefined = [...RecentCommands.entries.values()].at(-1);
    return !Object.isUndefined(newest) && newest[0].isUndoable && !newest[0].isUndone ? newest : null;
  }

  private static stateOf(recorded: TerminalCommandRecorded): string | null {
    if (recorded.isUndone)
      return Resources.recentUndone;
    if (recorded.changeCount === 0 && !Resources.isIncomplete(recorded.changeCount, recorded.reasons))
      return null;
    return recorded.isUndoable ? Resources.formatFilesChanged(recorded.changeCount) : Resources.recentNotUndoable;
  }

  private static entryIdOf(commandArguments: JsonValue): string | null {
    if (!Object.isObject(commandArguments) || Array.isArray(commandArguments))
      return null;
    const reader: JsonReader = JsonReader.fromValue(commandArguments);
    const entryId: JsonValue = reader.hasField(Resources.entryIdArgument) ? reader.readValue(Resources.entryIdArgument) : null;
    return Object.isString(entryId) ? entryId : null;
  }
}
