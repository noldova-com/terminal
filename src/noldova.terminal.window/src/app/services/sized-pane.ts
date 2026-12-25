/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { untracked, type Signal } from "@angular/core";
import type { TerminalSize } from "@noldova/terminal.protocol";
import type { Terminal } from "@xterm/xterm";

import type { ISizedPane } from "../interfaces/i-sized-pane.ts";
import type { PaneFitter } from "./pane-fitter.ts";

export class SizedPane implements ISizedPane {
  private readonly host: HTMLElement;
  private readonly terminal: Terminal;
  private readonly shown: Signal<boolean>;
  private readonly fitter: () => PaneFitter;

  public constructor(host: HTMLElement, terminal: Terminal, shown: Signal<boolean>, fitter: () => PaneFitter) {
    this.host = host;
    this.terminal = terminal;
    this.shown = shown;
    this.fitter = fitter;
  }

  public isShown(): boolean {
    return untracked(this.shown);
  }

  public hasFocus(): boolean {
    return this.host.contains(document.activeElement);
  }

  public follow(size: TerminalSize): void {
    this.terminal.resize(size.columns, size.rows);
  }

  public lead(): void {
    this.fitter().request();
  }
}
