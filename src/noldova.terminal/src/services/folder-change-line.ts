/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalShellKind } from "@noldova/terminal.protocol";

import { Resources } from "../resources.ts";

export class FolderChangeLine {
  public static format(kind: TerminalShellKind, folder: string): string | null {
    switch (kind) {
      case TerminalShellKind.PowerShell:
        return `${Resources.powerShellChangeFolder}${Resources.singleQuote}${folder.replace(Resources.powerShellSingleQuotes, "$&$&")}${Resources.singleQuote}`;
      case TerminalShellKind.Bash:
      case TerminalShellKind.Zsh:
        return `${Resources.posixChangeFolder}${Resources.singleQuote}${folder.replaceAll(Resources.singleQuote, Resources.posixQuotedSingleQuote)}${Resources.singleQuote}`;
      case TerminalShellKind.Fish:
        return `${Resources.posixChangeFolder}${Resources.singleQuote}${folder.replace(Resources.fishSingleQuotedSpecial,
          Resources.shellWordsPosixEscapeReplacement)}${Resources.singleQuote}`;
      default:
        return null;
    }
  }
}
