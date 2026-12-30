/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources, TerminalCommandRecorded } from "@noldova/terminal.protocol";

export class KeptCommand {
  public readonly recorded: TerminalCommandRecorded;
  public readonly folder: string | null;

  public constructor(recorded: TerminalCommandRecorded, folder: string | null) {
    this.recorded = recorded;
    this.folder = folder;
  }

  public static keep(commands: readonly KeptCommand[], command: KeptCommand): readonly KeptCommand[] {
    const kept: KeptCommand[] = commands.filter(t => t.recorded.entryId !== command.recorded.entryId);
    const index: number = commands.findIndex(t => t.recorded.entryId === command.recorded.entryId);
    kept.splice(index < 0 ? kept.length : index, 0, command);
    return kept.slice(-ProtocolResources.maximumCommandRows);
  }

  public static toText(commands: readonly KeptCommand[]): string {
    return JSON.stringify(commands.map(t => ({ recorded: t.recorded.toJson(), folder: t.folder })));
  }

  public static fromText(text: string | null): readonly KeptCommand[] {
    if (Object.isNull(text))
      return [];
    try {
      const values: unknown = JSON.parse(text);
      return Array.isArray(values) ? values.flatMap(t => KeptCommand.read(t)) : [];
    }
    catch {
      return [];
    }
  }

  private static read(value: unknown): KeptCommand[] {
    if (typeof value !== "object" || Object.isNull(value) || !("recorded" in value) || !("folder" in value))
      return [];
    const folder: unknown = value.folder;
    return typeof folder === "string" || Object.isNull(folder) ? [new KeptCommand(TerminalCommandRecorded.fromJson(value.recorded), folder)] : [];
  }
}
