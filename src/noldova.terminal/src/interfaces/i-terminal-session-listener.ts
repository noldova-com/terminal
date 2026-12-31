/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ITerminalSessionEvents, TerminalOutput, TerminalPaneReference, TerminalTitle } from "@noldova/terminal.protocol";

export interface ITerminalSessionListener extends Required<ITerminalSessionEvents> {
  onOutput(output: TerminalOutput): void;

  onTitleChanged(title: TerminalTitle): void;

  onDetached(pane: TerminalPaneReference): void;

  onFailed(sessionId: string, message: string): void;

  onLineEntered(command: string): void;

  onResizeUnasked(sessionId: string): void;

  /** A shell didn't take a key that waited for its start. */
  onInputFailed(sessionId: string, message: string): void;

  onEndFailed(sessionId: string, message: string): void;
}
