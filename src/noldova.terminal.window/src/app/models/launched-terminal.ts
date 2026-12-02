/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { computed, signal, type Signal, type WritableSignal } from "@angular/core";
import { TerminalShellKind, type TerminalFolderChanged } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { TerminalEndedException } from "../exceptions/terminal-ended.exception.ts";
import { TerminalFolderNotFollowedException } from "../exceptions/terminal-folder-not-followed.exception.ts";
import { TerminalFolderRefusedException } from "../exceptions/terminal-folder-refused.exception.ts";
import { TerminalRunNotTypedException } from "../exceptions/terminal-run-not-typed.exception.ts";
import { TerminalWithoutTabException } from "../exceptions/terminal-without-tab.exception.ts";
import type { ITerminalShowOptions } from "../interfaces/i-terminal-show-options.ts";
import type { ITerminalWriteOptions } from "../interfaces/i-terminal-write-options.ts";
import { LaunchedTab } from "./launched-tab.ts";
import type { TerminalEnd } from "./terminal-end.ts";

export class LaunchedTerminal {
  private readonly closeTabAsync: () => Promise<void>;
  private readonly writeTextAsync: (text: string, isEnter: boolean) => Promise<void>;
  private readonly moveAsync: (folder: string) => Promise<TerminalFolderChanged>;
  private readonly tab: LaunchedTab;
  private readonly hasEnded: WritableSignal<boolean> = signal<boolean>(false);
  private closing: Promise<void> | null = null;

  public readonly sessionId: string;
  public readonly ended: Promise<TerminalEnd>;
  public readonly commandEnded: Promise<number | null>;
  public readonly shellKind: TerminalShellKind;
  public readonly isShown: Signal<boolean>;
  public readonly firstPrompt: Promise<void>;
  public readonly marksPrompts: boolean;

  public constructor(sessionId: string, ended: Promise<TerminalEnd>, closeTabAsync: () => Promise<void> = () => Promise.resolve(),
    commandEnded: Promise<number | null> = ended.then(() => null), writeTextAsync: (text: string, isEnter: boolean) => Promise<void> = () => Promise.resolve(),
    shellKind: TerminalShellKind = TerminalShellKind.Other, moveAsync: ((folder: string) => Promise<TerminalFolderChanged>) | null = null,
    tab: LaunchedTab = LaunchedTab.none, firstPrompt: Promise<void> | null = null, marksPrompts: boolean = false) {
    this.sessionId = sessionId;
    this.ended = ended;
    this.commandEnded = commandEnded;
    this.closeTabAsync = closeTabAsync;
    this.writeTextAsync = writeTextAsync;
    this.shellKind = shellKind;
    this.moveAsync = moveAsync ?? (() => Promise.reject(new TerminalFolderNotFollowedException(sessionId, shellKind)));
    this.tab = tab;
    this.isShown = computed(() => !this.hasEnded() && tab.isShown());
    this.firstPrompt = firstPrompt ?? ended.then(() => {
      throw new TerminalEndedException(sessionId);
    });
    this.marksPrompts = marksPrompts;
    void this.firstPrompt.catch(() => undefined);
    void ended.then(() => {
      this.hasEnded.set(true);
    });
  }

  public closeAsync(): Promise<void> {
    if (this.hasEnded())
      return Promise.resolve();
    this.closing ??= this.closeTabAsync();
    return this.closing;
  }

  public async showAsync(options: ITerminalShowOptions = {}): Promise<void> {
    if (this.hasEnded())
      throw new TerminalEndedException(this.sessionId);
    const showAsync: ((isFocused: boolean, revealDock: boolean) => Promise<void>) | null = this.tab.showAsync;
    if (Object.isNull(showAsync))
      throw new TerminalWithoutTabException(this.sessionId);
    await showAsync(options.focus === true, options.revealDock !== false);
  }

  public hideDock(): void {
    if (!this.hasEnded())
      this.tab.hideDock();
  }

  public async changeFolderAsync(folder: string): Promise<string> {
    if (this.hasEnded())
      throw new TerminalEndedException(this.sessionId);
    if (!Resources.followedShellKinds.includes(this.shellKind))
      throw new TerminalFolderNotFollowedException(this.sessionId, this.shellKind);
    const changed: TerminalFolderChanged = await this.moveAsync(folder);
    if (!changed.followsFolders)
      throw new TerminalFolderNotFollowedException(this.sessionId, this.shellKind);
    if (!Object.isNull(changed.notTyped))
      throw new TerminalRunNotTypedException(this.sessionId, changed.notTyped);
    if (Object.isNull(changed.cwd))
      throw new TerminalFolderRefusedException(this.sessionId, folder);
    return changed.cwd;
  }

  public async writeAsync(text: string, options: ITerminalWriteOptions = {}): Promise<void> {
    if (this.hasEnded())
      throw new TerminalEndedException(this.sessionId);
    await this.writeTextAsync(text, options.enter === true);
  }
}
