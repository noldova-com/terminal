/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What one activation of the window part does with its terminals' tabs. */
export class TerminalTabRecord {
  private readonly open: Set<string> = new Set<string>();
  private isAsked: boolean = false;

  /** Whether the tabs are documents, which stays as it was when the activation registered them. */
  public readonly areDocuments: boolean;

  public constructor(areDocuments: boolean) {
    this.areDocuments = areDocuments;
  }

  /** Whether a terminal's tab opened, or was asked for, since the activation began. */
  public get hasOpened(): boolean {
    return this.isAsked;
  }

  public ask(): void {
    this.isAsked = true;
  }

  public add(sessionId: string): void {
    this.isAsked = true;
    this.open.add(sessionId);
  }

  public remove(sessionId: string): void {
    this.open.delete(sessionId);
  }

  public has(sessionId: string): boolean {
    return this.open.has(sessionId);
  }
}
