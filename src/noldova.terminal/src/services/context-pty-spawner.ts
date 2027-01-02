/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type AttachedPseudoTerminal, type IPseudoTerminalLibrary, type IRuntimePartContext, LastingPseudoTerminalOptions, type LastingPseudoTerminalRecord, type LastingPseudoTerminals,
  type PseudoTerminal, PseudoTerminalHostChangedException, PseudoTerminalNotFoundException, PseudoTerminalRequest } from "@noldova/desktop.runtime";

import { TerminalSize } from "@noldova/terminal.protocol";

import type { IPtyProcess } from "../interfaces/i-pty-process.ts";
import type { IPtySpawner } from "../interfaces/i-pty-spawner.ts";
import { AttachedPty } from "../models/attached-pty.ts";
import type { ListedShells } from "../models/listed-shells.ts";
import { ContextPtyProcess } from "./context-pty-process.ts";

export class ContextPtySpawner implements IPtySpawner {
  private readonly context: IRuntimePartContext;
  private library: Promise<IPseudoTerminalLibrary> | undefined;

  public constructor(context: IRuntimePartContext) {
    this.context = context;
    this.library = undefined;
  }

  public async spawnAsync(
    file: string,
    args: readonly string[] | string,
    folder: string,
    columns: number,
    rows: number,
    environment: Readonly<Record<string, string>>,
    inheritCursor: boolean,
    lastingKey: string | null = null): Promise<IPtyProcess> {
    this.library ??= import("node-pty");
    const library: IPseudoTerminalLibrary = await this.library;
    const lasting: { lasting?: LastingPseudoTerminalOptions } = Object.isNull(lastingKey)
      ? {}
      : { lasting: new LastingPseudoTerminalOptions(lastingKey, import.meta.resolve("node-pty")) };
    const request: PseudoTerminalRequest = Object.isString(args)
      ? new PseudoTerminalRequest(library, file, [], folder, columns, rows, environment, { inheritCursor, commandLine: args, ...lasting })
      : new PseudoTerminalRequest(library, file, args, folder, columns, rows, environment, { inheritCursor, ...lasting });
    const terminal: PseudoTerminal = await this.context.startPseudoTerminalAsync(request);
    return new ContextPtyProcess(terminal);
  }

  public async attachAsync(key: string, hostId: string, toDiscarded: (replay: string, isTruncated: boolean) => number = () => 0, onlyRunning: boolean = false): Promise<AttachedPty | null> {
    const record: LastingPseudoTerminalRecord | null = await this.findAsync(key, hostId);
    if (Object.isNull(record) || onlyRunning && !Object.isNull(record.exit))
      return null;
    try {
      const { terminal, replay, isTruncated }: AttachedPseudoTerminal = await this.context.attachPseudoTerminalAsync(key, hostId);
      // It can have ended since its record was read.
      if (onlyRunning && terminal.hasExited)
        return null;
      const discarded: number = toDiscarded(replay, isTruncated);
      const played: string = replay.slice(discarded);
      return new AttachedPty(new ContextPtyProcess(terminal, played), isTruncated, played.length, new TerminalSize(record.columns, record.rows), played, replay.slice(0, discarded));
    }
    catch (error: unknown) {
      if (error instanceof PseudoTerminalNotFoundException)
        return null;
      throw error;
    }
  }

  public async listLastingAsync(): Promise<ListedShells> {
    const { host, records, mayOthersRun }: LastingPseudoTerminals = await this.context.readLastingPseudoTerminalsAsync();
    return { hostId: host?.id ?? null, shells: records.map(t => ({ key: t.key, program: t.program, hasExited: !Object.isNull(t.exit) })), mayOthersRun };
  }

  public async forgetAsync(key: string, hostId: string | null, onlyEnded: boolean = false): Promise<boolean> {
    const host: string | null = hostId ?? (await this.context.readLastingPseudoTerminalsAsync()).host?.id ?? null;
    const record: LastingPseudoTerminalRecord | null = Object.isNull(host) ? null : await this.findAsync(key, host);
    if (Object.isNull(host) || Object.isNull(record))
      return true;
    if (onlyEnded && Object.isNull(record.exit))
      return false;
    try {
      await this.context.forgetPseudoTerminalAsync(key, host);
    }
    catch (error: unknown) {
      if (!(error instanceof PseudoTerminalNotFoundException))
        throw error;
    }
    return true;
  }

  /** The shell in the terminal host that is meant. What another host says tells nothing of it. */
  private async findAsync(key: string, hostId: string): Promise<LastingPseudoTerminalRecord | null> {
    const { host, records }: LastingPseudoTerminals = await this.context.readLastingPseudoTerminalsAsync();
    if (host?.id !== hostId)
      throw new PseudoTerminalHostChangedException(key);
    return records.find(t => t.key === key) ?? null;
  }
}
