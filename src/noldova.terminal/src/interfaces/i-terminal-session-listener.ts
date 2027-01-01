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

  /**
   * Called before a command's text is read: as its line is entered in Command Prompt, with null, or as it starts in a shell with an integration, with how long
   * its prompt had waited. What it returns takes the text for the suggestions, if they may have it.
   */
  expectCommand(promptMilliseconds: number | null): (command: string) => void;

  onResizeUnasked(sessionId: string): void;

  /** A shell didn't take a key that waited for its start. */
  onInputFailed(sessionId: string, message: string): void;

  /** An interrupt went to a starting shell before it was ready, and no marked prompt followed. */
  onMarksMissing(sessionId: string): void;

  onEndFailed(sessionId: string, message: string): void;
}
