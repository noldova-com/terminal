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
  private readonly closed: Set<string> = new Set<string>();
  private readonly requests: Set<Promise<void>> = new Set<Promise<void>>();
  private anyOpened: boolean = false;

  /** Whether the tabs are documents, which stays as it was when the activation registered them. */
  public readonly areDocuments: boolean;

  public constructor(areDocuments: boolean) {
    this.areDocuments = areDocuments;
  }

  /** Whether a terminal's tab opened since the activation began, also one that closed again. */
  public get hasOpened(): boolean {
    return this.anyOpened;
  }

  /** Counts a new terminal as on its way until its tab opened or it failed. */
  public async trackAsync(request: Promise<void>): Promise<void> {
    this.requests.add(request);
    try {
      await request;
    }
    finally {
      this.requests.delete(request);
    }
  }

  /** Ends once no new terminal is on its way. */
  public async settleAsync(): Promise<void> {
    while (this.requests.size > 0)
      await Promise.allSettled(this.requests);
  }

  public add(sessionId: string): void {
    this.anyOpened = true;
    this.open.add(sessionId);
    this.closed.delete(sessionId);
  }

  public remove(sessionId: string): void {
    this.open.delete(sessionId);
    this.closed.add(sessionId);
  }

  public has(sessionId: string): boolean {
    return this.open.has(sessionId);
  }

  /** Whether a terminal's tab closed, or the terminal ended, since the activation began. */
  public hasClosed(sessionId: string): boolean {
    return this.closed.has(sessionId);
  }
}
