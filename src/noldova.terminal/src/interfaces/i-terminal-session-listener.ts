/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ITerminalSessionEvents, TerminalCommandStart, TerminalOutput, TerminalPaneReference, TerminalTitle } from "@noldova/terminal.protocol";

export interface ITerminalSessionListener extends Required<Omit<ITerminalSessionEvents, "onOutputStarted">> {
  /** `isHidden` tells that the line was typed with a space before it, so its text is kept nowhere. */
  onOutputStarted(start: TerminalCommandStart, startedAt: number, isHidden: boolean): void;

  onOutput(output: TerminalOutput): void;

  onTitleChanged(title: TerminalTitle): void;

  onDetached(pane: TerminalPaneReference): void;

  onFailed(sessionId: string, message: string): void;

  onLineEntered(command: string): void;

  onResizeUnasked(sessionId: string): void;

  onReplayRead(sessionId: string, commandOffsets: readonly number[]): void;

  onEndFailed(sessionId: string, message: string): void;
}
