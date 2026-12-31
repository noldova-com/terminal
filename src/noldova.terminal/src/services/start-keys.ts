/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../resources.ts";

/**
 * Keeps an interrupt typed before the shell can take one without losing its prompt marks, and what is typed after it, until the session releases it.
 * Before the shell runs Terminal's start script, an interrupt would stop it from ever reading it, and while it gets its first prompt ready, that prompt would have no marks.
 * A start that hangs can always be stopped: the interrupt waits a short time only, and a second one takes everything along at once.
 * Nothing is dropped, and nothing changes its order.
 */
export class StartKeys {
  private readonly isStarting: () => boolean;
  private readonly failed: (error: unknown) => void;
  private kept: readonly (() => void)[] = [];
  private limit: NodeJS.Timeout | null = null;
  private isOver: boolean = false;

  /** `failed` hears why the shell didn't take what was kept. */
  public constructor(isStarting: () => boolean, failed: (error: unknown) => void) {
    this.isStarting = isStarting;
    this.failed = failed;
  }

  /** Types the keys now, or once they are released. */
  public type(keys: string, write: () => void): void {
    const interrupts: number = keys.split(Resources.interruptKey).length - 1;
    const isWaiting: boolean = this.kept.length > 0;
    if (!isWaiting && (this.isOver || interrupts === 0 || !this.isStarting())) {
      write();
      return;
    }
    this.kept = [...this.kept, write];
    if (interrupts > (isWaiting ? 0 : 1))
      this.release();
    else
      this.limit ??= setTimeout(() => this.release(), Resources.startInterruptMilliseconds);
  }

  /** Types what was kept, and keeps nothing from here on: the shell can take an interrupt, it is over, or the wait is. */
  public release(): void {
    this.isOver = true;
    clearTimeout(this.limit ?? undefined);
    this.limit = null;
    const { kept } = this;
    this.kept = [];
    for (const write of kept)
      try {
        write();
      }
      catch (error: unknown) {
        this.failed(error);
      }
  }
}
