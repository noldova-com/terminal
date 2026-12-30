/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonValue } from "@noldova/context.json";
import type { IWindowPartContext } from "@noldova/desktop.window";
import { TerminalAckParams, TerminalAttachment, TerminalCommandAdded, TerminalCommandRecorded, TerminalCwd, TerminalExited, TerminalInputParams, TerminalLinePage, TerminalLinesParams, TerminalNames, TerminalOutput, TerminalPaneReference, TerminalReference, TerminalResizeParams, TerminalTitle, TerminalVisibilityParams, type TerminalExit, type TerminalSize } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import type { ITerminalSink } from "../interfaces/i-terminal-sink.ts";
import type { EnteredInput } from "../models/entered-input.ts";
import { TerminalRuntimeClient } from "./terminal-runtime-client.ts";

export class TerminalConnection {
  private static readonly opened: Set<TerminalConnection> = new Set<TerminalConnection>();
  private readonly context: IWindowPartContext;
  private readonly sessionId: string;
  private readonly paneId: string;
  private readonly sink: ITerminalSink;
  private readonly unsubscribes: (() => void)[] = [];
  private buffered: TerminalOutput[] | null = null;
  private addedCommands: string[] | null = null;
  private heldExit: TerminalExit | null = null;
  private isRunningHeld: boolean = false;
  private expected: number = 0;
  private attempt: number = 0;
  private stalledAttempt: number | null = null;
  private drawingAttempt: number | null = null;
  private refreshing: number | null = null;
  private isAttached: boolean = false;
  private isVisible: boolean = false;
  private hasClosed: boolean = false;
  private isDetachSent: boolean = false;
  private goneAttempt: number | null = null;

  public constructor(context: IWindowPartContext, sessionId: string, paneId: string, sink: ITerminalSink) {
    this.context = context;
    this.sessionId = sessionId;
    this.paneId = paneId;
    this.sink = sink;
  }

  public get isClosed(): boolean {
    return this.hasClosed;
  }

  /** Whether the text it gave is the terminal's text as it is now. */
  public get isAttachedNow(): boolean {
    return this.isAttached && !this.hasClosed;
  }

  public static isOpenFor(sessionId: string): boolean {
    return [...TerminalConnection.opened].some(t => t.sessionId === sessionId);
  }

  public static reattachAll(): void {
    for (const connection of TerminalConnection.opened)
      connection.reattach();
  }

  public async openAsync(): Promise<void> {
    TerminalConnection.opened.add(this);
    this.listen(TerminalNames.outputEvent, t => this.accept(TerminalOutput.fromJson(t)));
    this.listen(TerminalNames.exitedEvent, t => this.showExit(TerminalExited.fromJson(t)));
    this.listen(TerminalNames.restartedEvent, t => this.showRunning(TerminalReference.fromJson(t)));
    this.listen(TerminalNames.titleChangedEvent, t => this.showTitle(TerminalTitle.fromJson(t)));
    this.listen(TerminalNames.cwdChangedEvent, t => this.showCwd(TerminalCwd.fromJson(t)));
    this.listen(TerminalNames.detachedEvent, t => this.detach(TerminalPaneReference.fromJson(t)));
    this.listen(TerminalNames.commandAddedEvent, t => this.addCommand(TerminalCommandAdded.fromJson(t)));
    this.listen(TerminalNames.commandRecordedEvent, t => this.showRecorded(TerminalCommandRecorded.fromJson(t)));
    await this.attachAsync();
  }

  public setVisible(isVisible: boolean): void {
    if (this.hasClosed || isVisible === this.isVisible)
      return;
    this.isVisible = isVisible;
    if (this.isAttached) {
      if (!this.isGone())
        this.send(TerminalNames.visibilityMethod, new TerminalVisibilityParams(this.sessionId, this.paneId, isVisible).toJson());
    }
    else if (isVisible && Object.isNull(this.buffered))
      void this.attachAsync();
  }

  public input(data: string): void {
    if (!this.hasClosed && !this.isGone() && data.length > 0)
      this.send(TerminalNames.inputMethod, new TerminalInputParams(this.sessionId, data).toJson());
  }

  /** Types it, and tells what others may get of it. No answer keeps it back. */
  public async inputSharedAsync(data: string, receivers: number): Promise<EnteredInput> {
    if (this.hasClosed || this.isGone() || data.length === 0)
      return Resources.heldInput;
    const attempt: number = this.attempt;
    try {
      return await this.context.requestAsync(Resources.inputSharedMethod, { sessionId: this.sessionId, data, receivers }) as EnteredInput;
    }
    catch (error) {
      this.fail(Resources.inputSharedMethod, attempt, error);
      return Resources.heldInput;
    }
  }

  public resize(size: TerminalSize): void {
    if (this.isSending())
      this.send(TerminalNames.resizeMethod, new TerminalResizeParams(this.sessionId, size).toJson());
  }

  public async refreshAsync(): Promise<void> {
    if (this.hasClosed)
      return;
    const isAttached: boolean = this.isAttached;
    const attaching: Promise<void> = this.attachAsync();
    this.refreshing = isAttached ? this.attempt : null;
    try {
      await attaching;
    }
    finally {
      this.refreshing = null;
    }
  }

  public async readLinesAsync(start: number, limit: number): Promise<TerminalLinePage> {
    return TerminalLinePage.fromJson(await this.context.requestAsync(TerminalNames.linesMethod, new TerminalLinesParams(this.sessionId, start, limit).toJson()));
  }

  public close(): void {
    if (this.hasClosed)
      return;
    this.hasClosed = true;
    TerminalConnection.opened.delete(this);
    for (const unsubscribe of this.unsubscribes.splice(0))
      unsubscribe();
    if (this.isSending())
      this.sendDetach();
    this.isAttached = false;
    this.refreshing = null;
    this.buffered = null;
  }

  private async attachAsync(): Promise<void> {
    const isRecovering: boolean = this.stalledAttempt === this.attempt;
    const attempt: number = ++this.attempt;
    this.isAttached = false;
    const buffered: TerminalOutput[] = [];
    this.buffered = buffered;
    const addedCommands: string[] = [];
    this.addedCommands = addedCommands;
    this.heldExit = null;
    this.isRunningHeld = false;
    let attachment: TerminalAttachment;
    try {
      attachment = TerminalAttachment.fromJson(await this.context.requestAsync(TerminalNames.attachMethod, new TerminalPaneReference(this.sessionId, this.paneId)
        .toJson()));
    }
    catch (error) {
      this.context.log(Resources.formatRequestFailed(TerminalNames.attachMethod, error));
      this.lose(attempt, TerminalRuntimeClient.isNotFound(error));
      return;
    }
    if (attempt !== this.attempt || this.hasClosed) {
      this.detachClosed(attempt);
      return;
    }

    try {
      this.drawingAttempt = attempt;
      await this.sink.drawAsync(attachment, isRecovering);
    }
    catch (error) {
      this.context.log(Resources.formatDrawFailed(error));
      this.lose(attempt);
      return;
    }
    if (attempt !== this.attempt || this.hasClosed) {
      this.detachClosed(attempt);
      return;
    }

    this.buffered = null;
    this.addedCommands = null;
    if (this.stalledAttempt === attempt) {
      if (this.isVisible)
        await this.attachAsync();
      return;
    }
    for (const command of addedCommands)
      this.sink.addCommand(command);
    this.sink.showTitle(attachment.title);
    if (!Object.isNull(attachment.cwd))
      this.sink.showCwd(attachment.cwd);
    const heldExit: TerminalExit | null = this.heldExit;
    const isRunningHeld: boolean = this.isRunningHeld;
    this.heldExit = null;
    this.isRunningHeld = false;
    this.expected = attachment.offset;
    this.isAttached = true;
    if (!Object.isNull(heldExit))
      this.sink.showExit(heldExit);
    else if (isRunningHeld)
      this.sink.showRunning();
    else if (!Object.isNull(attachment.exit))
      this.sink.showExit(attachment.exit);
    this.send(TerminalNames.visibilityMethod, new TerminalVisibilityParams(this.sessionId, this.paneId, this.isVisible).toJson());
    for (const output of buffered)
      this.accept(output);
  }

  private lose(attempt: number, isLost: boolean = true): void {
    if (attempt !== this.attempt || this.hasClosed)
      return;
    this.buffered = null;
    this.addedCommands = null;
    if (isLost)
      this.sink.showLost();
  }

  private reattach(): void {
    this.isAttached = false;
    if (this.isVisible)
      void this.attachAsync();
  }

  private accept(output: TerminalOutput): void {
    if (output.sessionId !== this.sessionId || this.stalledAttempt === this.attempt)
      return;
    if (!Object.isNull(this.buffered)) {
      this.buffered.push(output);
      return;
    }
    const end: number = output.endOffset;
    if (!this.isAttached || end <= this.expected)
      return;
    if (output.offset > this.expected) {
      void this.attachAsync();
      return;
    }
    const previous: number = this.expected;
    const data: string = output.data.slice(previous - output.offset);
    this.expected = end;
    this.sink.follow(output.stored);
    let from: number = 0;
    for (const input of output.inputs) {
      if (input.offset < previous || input.offset === previous && Object.isNull(input.start))
        continue;
      const index: number = input.offset - previous;
      this.sink.write(data.slice(from, index), () => {
        this.sink.markInput(input.edge, input.start, input.offset);
        if (!Object.isNull(input.step))
          this.sink.markCommand(input.step, input.exitCode, input.offset);
      });
      from = index;
    }
    this.sink.write(data.slice(from), () => this.acknowledge(end));
  }

  private addCommand(added: TerminalCommandAdded): void {
    if (added.sessionId !== this.sessionId)
      return;
    if (Object.isNull(this.addedCommands))
      this.sink.addCommand(added.command);
    else
      this.addedCommands.push(added.command);
  }

  private showRecorded(recorded: TerminalCommandRecorded): void {
    if (recorded.sessionId === this.sessionId && this.isAttached)
      this.sink.showRecorded(recorded);
  }

  private showExit(exited: TerminalExited): void {
    if (exited.sessionId !== this.sessionId)
      return;
    if (Object.isNull(this.buffered))
      this.sink.showExit(exited.exit);
    else {
      this.heldExit = exited.exit;
      this.isRunningHeld = false;
    }
  }

  private showRunning(reference: TerminalReference): void {
    if (reference.sessionId !== this.sessionId)
      return;
    if (!Object.isNull(this.buffered)) {
      this.heldExit = null;
      this.isRunningHeld = true;
    }
    else if (this.isAttached)
      this.sink.showRunning();
  }

  private showTitle(title: TerminalTitle): void {
    if (title.sessionId === this.sessionId)
      this.sink.showTitle(title.title);
  }

  private showCwd(cwd: TerminalCwd): void {
    if (cwd.sessionId === this.sessionId)
      this.sink.showCwd(cwd.cwd);
  }

  private detach(pane: TerminalPaneReference): void {
    if (pane.sessionId !== this.sessionId || pane.paneId !== this.paneId)
      return;
    if (!Object.isNull(this.buffered) && this.drawingAttempt === this.attempt) {
      this.stalledAttempt = this.attempt;
      this.buffered.length = 0;
    }
    else if (this.isAttached)
      this.reattach();
  }

  private detachClosed(attempt: number): void {
    if (attempt === this.attempt && !this.isDetachSent)
      this.sendDetach();
  }

  private sendDetach(): void {
    this.isDetachSent = true;
    this.send(TerminalNames.detachMethod, new TerminalPaneReference(this.sessionId, this.paneId).toJson());
  }

  private isSending(): boolean {
    return !this.isGone() && (this.isAttached || this.refreshing === this.attempt);
  }

  private acknowledge(offset: number): void {
    if (this.isAttached && !this.isGone())
      this.send(TerminalNames.ackMethod, new TerminalAckParams(this.sessionId, this.paneId, offset).toJson());
  }

  private listen(event: string, listener: (payload: JsonValue) => void): void {
    this.unsubscribes.push(this.context.onEvent(event, t => {
      try {
        listener(t);
      }
      catch (error) {
        this.context.log(Resources.formatRequestFailed(event, error));
      }
    }));
  }

  private isGone(): boolean {
    return this.goneAttempt === this.attempt;
  }

  private send(method: string, parameters: JsonValue): void {
    const attempt: number = this.attempt;
    this.context.requestAsync(method, parameters).then(undefined, (error: unknown) => this.fail(method, attempt, error));
  }

  private fail(method: string, attempt: number, error: unknown): void {
    if (!TerminalRuntimeClient.isNotFound(error))
      this.context.log(Resources.formatRequestFailed(method, error));
    else if (attempt === this.attempt)
      this.goneAttempt = attempt;
  }
}
