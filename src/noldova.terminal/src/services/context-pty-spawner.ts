/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type AttachedPseudoTerminal, type IPseudoTerminalLibrary, type IRuntimePartContext, LastingPseudoTerminalOptions, type LastingPseudoTerminalRecord, type PseudoTerminal,
  PseudoTerminalNotFoundException, PseudoTerminalRequest } from "@noldova/desktop.runtime";

import { TerminalSize } from "@noldova/terminal.protocol";

import type { IPtyProcess } from "../interfaces/i-pty-process.ts";
import type { IPtySpawner } from "../interfaces/i-pty-spawner.ts";
import { AttachedPty } from "../models/attached-pty.ts";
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

  public async attachAsync(key: string): Promise<AttachedPty | null> {
    const kept: LastingPseudoTerminalRecord | undefined = (await this.context.listLastingPseudoTerminalsAsync()).find(t => t.key === key);
    let attached: AttachedPseudoTerminal;
    try {
      attached = await this.context.attachPseudoTerminalAsync(key);
    }
    catch (error: unknown) {
      if (error instanceof PseudoTerminalNotFoundException)
        return null;
      throw error;
    }
    return new AttachedPty(new ContextPtyProcess(attached.terminal, attached.replay), attached.isTruncated, attached.replay.length,
      Object.isUndefined(kept) ? null : new TerminalSize(kept.columns, kept.rows), attached.replay);
  }

  public async listLastingKeysAsync(): Promise<readonly string[]> {
    return (await this.context.listLastingPseudoTerminalsAsync()).map(t => t.key);
  }

  public async forgetAsync(key: string): Promise<void> {
    try {
      await this.context.forgetPseudoTerminalAsync(key);
    }
    catch (error: unknown) {
      if (!(error instanceof PseudoTerminalNotFoundException))
        throw error;
    }
  }
}
