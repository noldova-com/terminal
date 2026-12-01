/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { JsonException } from "@noldova/context.json";
import type { IWindowPartContext } from "@noldova/desktop.window";
import { TerminalCommandEnded, TerminalCommandStart, TerminalCommandStarted, TerminalCwd, TerminalExited, TerminalNames, TerminalReference,
  TerminalScreen } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { TerminalNotActiveException } from "../exceptions/terminal-not-active.exception.ts";
import type { ITerminalListener } from "../interfaces/i-terminal-listener.ts";
import { TerminalListeners } from "./terminal-listeners.ts";
import { TerminalPart } from "./terminal-part.ts";

export class TerminalListener {
  public static listen(sessionId: string, events: ITerminalListener): () => void {
    const context: IWindowPartContext | null = TerminalPart.context;
    if (Object.isNull(context))
      throw new TerminalNotActiveException();
    const stops: (() => void)[] = [
      TerminalListener.on(context, TerminalNames.commandStartedEvent, TerminalCommandStarted.fromJson, t => {
        if (t.sessionId === sessionId)
          events.onCommandStarted?.(t);
      }),
      TerminalListener.on(context, TerminalNames.outputStartedEvent, TerminalCommandStart.fromJson, t => {
        if (t.sessionId === sessionId)
          events.onOutputStarted?.(t);
      }),
      TerminalListener.on(context, TerminalNames.outputPrintedEvent, TerminalReference.fromJson, t => {
        if (t.sessionId === sessionId)
          events.onOutputPrinted?.(t);
      }),
      TerminalListener.on(context, TerminalNames.commandEndedEvent, TerminalCommandEnded.fromJson, t => {
        if (t.sessionId === sessionId)
          events.onCommandEnded?.(t);
      }),
      TerminalListener.on(context, TerminalNames.promptStartedEvent, TerminalReference.fromJson, t => {
        if (t.sessionId === sessionId)
          events.onPromptStarted?.(t);
      }),
      TerminalListener.on(context, TerminalNames.cwdChangedEvent, TerminalCwd.fromJson, t => {
        if (t.sessionId === sessionId)
          events.onCwdChanged?.(t);
      }),
      TerminalListener.on(context, TerminalNames.screenChangedEvent, TerminalScreen.fromJson, t => {
        if (t.sessionId === sessionId)
          events.onScreenChanged?.(t);
      }),
      TerminalListener.on(context, TerminalNames.exitedEvent, TerminalExited.fromJson, t => {
        if (t.sessionId === sessionId)
          events.onExited?.(t);
      })
    ];
    TerminalListeners.add(stops, () => {
      try {
        events.onDetached?.();
      }
      catch (error) {
        context.log(Resources.formatDetachedFailed(error));
      }
    });
    return () => TerminalListeners.stop(stops);
  }

  private static on<T>(context: IWindowPartContext, event: string, read: (value: unknown) => T, handle: (value: T) => void): () => void {
    return context.onEvent(event, t => {
      let value: T;
      try {
        value = read(t);
      }
      catch (error) {
        if (!(error instanceof JsonException))
          throw error;
        context.log(Resources.formatEventUnread(event, error));
        return;
      }
      handle(value);
    });
  }
}
