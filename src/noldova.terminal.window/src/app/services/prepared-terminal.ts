/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IWindowPartContext } from "@noldova/desktop.window";
import type { TerminalAttachment, TerminalCommandRecorded, TerminalCommandStep, TerminalExit, TerminalInputEdge, TerminalInputStart, TerminalLineRange } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import type { ITerminalSink } from "../interfaces/i-terminal-sink.ts";
import { TerminalConnection } from "./terminal-connection.ts";

/**
 * The text of a terminal whose tab wasn't opened yet, kept up to date, so that its pane can show it in its first frame.
 * It holds what its connection says until a pane takes it, and hands everything on after that.
 */
export class PreparedTerminal implements ITerminalSink {
  private static readonly waiting: Map<string, PreparedTerminal> = new Map<string, PreparedTerminal>();
  private static readonly asked: Set<string> = new Set<string>();
  private readonly held: ((sink: ITerminalSink) => void)[] = [];
  private attachment: TerminalAttachment | null = null;
  private heldLength: number = 0;
  private sink: ITerminalSink | null = null;

  public readonly connection: TerminalConnection;

  private constructor(context: IWindowPartContext, sessionId: string) {
    this.connection = new TerminalConnection(context, sessionId, crypto.randomUUID(), this);
  }

  /** Loads the text of each terminal without a pane, one after another. */
  public static async prepareAsync(context: IWindowPartContext, sessionIds: readonly string[]): Promise<void> {
    for (const sessionId of sessionIds)
      PreparedTerminal.asked.add(sessionId);
    for (const sessionId of sessionIds) {
      // A terminal that was closed meanwhile isn't asked for any more.
      if (!PreparedTerminal.asked.delete(sessionId) || PreparedTerminal.waiting.has(sessionId) || TerminalConnection.isOpenFor(sessionId))
        continue;
      const prepared: PreparedTerminal = new PreparedTerminal(context, sessionId);
      PreparedTerminal.waiting.set(sessionId, prepared);
      await prepared.connection.openAsync();
    }
  }

  public static take(sessionId: string): PreparedTerminal | null {
    const prepared: PreparedTerminal | null = PreparedTerminal.waiting.get(sessionId) ?? null;
    PreparedTerminal.waiting.delete(sessionId);
    return prepared;
  }

  public static forget(sessionId: string): void {
    PreparedTerminal.asked.delete(sessionId);
    PreparedTerminal.take(sessionId)?.connection.close();
  }

  public static forgetAll(): void {
    PreparedTerminal.asked.clear();
    for (const sessionId of [...PreparedTerminal.waiting.keys()])
      PreparedTerminal.forget(sessionId);
  }

  /** Whether there is a text to draw at once. */
  public get isReady(): boolean {
    return !Object.isNull(this.attachment) && this.connection.isAttachedNow;
  }

  /** Draws what was held on the pane, which gets everything directly from then on. */
  public async giveToAsync(sink: ITerminalSink): Promise<void> {
    try {
      // The connection may attach again while the pane draws.
      for (let attachment: TerminalAttachment | null = this.takeAttachment(); !Object.isNull(attachment); attachment = this.takeAttachment())
        await sink.drawAsync(attachment, false);
    }
    catch (error) {
      this.drop();
      this.sink = sink;
      sink.showLost();
      throw error;
    }
    this.sink = sink;
    for (const give of this.held.splice(0))
      give(sink);
  }

  public async drawAsync(attachment: TerminalAttachment, isRecovering: boolean): Promise<void> {
    if (!Object.isNull(this.sink)) {
      await this.sink.drawAsync(attachment, isRecovering);
      return;
    }
    this.drop();
    this.attachment = attachment;
  }

  public write(data: string, written: () => void): void {
    this.give(t => t.write(data, written));
    if (!Object.isNull(this.sink))
      return;
    this.heldLength += data.length;
    // A busy terminal's text is fetched anew rather than held without an end.
    if (this.heldLength > Resources.preparedLength) {
      this.drop();
      void this.connection.refreshAsync();
    }
  }

  public markInput(edge: TerminalInputEdge, start: TerminalInputStart | null, offset: number): void {
    this.give(t => t.markInput(edge, start, offset));
  }

  public markCommand(step: TerminalCommandStep, exitCode: number | null, offset: number): void {
    this.give(t => t.markCommand(step, exitCode, offset));
  }

  public addCommand(command: string): void {
    this.give(t => t.addCommand(command));
  }

  public showRecorded(recorded: TerminalCommandRecorded): void {
    this.give(t => t.showRecorded(recorded));
  }

  public follow(stored: TerminalLineRange): void {
    this.give(t => t.follow(stored));
  }

  public showTitle(title: string): void {
    this.give(t => t.showTitle(title));
  }

  public showCwd(cwd: string): void {
    this.give(t => t.showCwd(cwd));
  }

  public showExit(exit: TerminalExit): void {
    this.give(t => t.showExit(exit));
  }

  public showRunning(): void {
    this.give(t => t.showRunning());
  }

  public showLost(): void {
    this.give(t => t.showLost());
  }

  private give(call: (sink: ITerminalSink) => void): void {
    if (Object.isNull(this.sink))
      this.held.push(call);
    else
      call(this.sink);
  }

  private takeAttachment(): TerminalAttachment | null {
    const attachment: TerminalAttachment | null = this.attachment;
    this.attachment = null;
    return attachment;
  }

  private drop(): void {
    this.attachment = null;
    this.held.length = 0;
    this.heldLength = 0;
  }
}
