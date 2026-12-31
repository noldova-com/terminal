/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalInputEdge, TerminalInputMark, type TerminalInputStart } from "@noldova/terminal.protocol";

import type { ICommandPromptLineListener } from "../interfaces/i-command-prompt-line-listener.ts";
import type { ITerminalSessionListener } from "../interfaces/i-terminal-session-listener.ts";
import type { OutputBatcher } from "./output-batcher.ts";

export class CommandPromptLineReporter implements ICommandPromptLineListener {
  private readonly sessionId: string;
  private readonly batcher: OutputBatcher;
  private readonly listener: ITerminalSessionListener;
  private readonly endInput: () => void;

  public constructor(sessionId: string, batcher: OutputBatcher, listener: ITerminalSessionListener, endInput: () => void) {
    this.sessionId = sessionId;
    this.batcher = batcher;
    this.listener = listener;
    this.endInput = endInput;
  }

  public onFound(start: TerminalInputStart): void {
    this.batcher.append(String.empty, [new TerminalInputMark(0, TerminalInputEdge.Start, start)]);
  }

  public onEnding(): void {
    this.endInput();
  }

  public onEntering(): (command: string) => void {
    return this.listener.expectCommand(null);
  }

  public onFailed(message: string): void {
    this.listener.onFailed(this.sessionId, message);
  }
}
