/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { HeldKeys } from "../models/held-keys.ts";
import { Resources } from "../resources.ts";

/**
 * Keeps an interrupt typed before the shell can take one without losing its prompt marks, and what is typed after it, until the session releases it.
 * Before the shell runs Terminal's start script, an interrupt would stop it from ever reading it, and while it gets its first prompt ready, that prompt would have no marks.
 * A start that hangs can always be stopped: the interrupt waits a short time only, and a second one takes everything along at once.
 * What was kept is typed in one piece, in its order, so a shell that refuses it gets no later part of it.
 */
export class StartKeys {
  private readonly isStarting: () => boolean;
  private readonly write: (keys: string, failed: ((error: unknown) => void) | null) => void;
  private readonly failed: (error: unknown) => void;
  private readonly gaveUp: () => void;
  private kept: readonly HeldKeys[] = [];
  private limit: NodeJS.Timeout | null = null;
  private isOver: boolean = false;

  /** `failed` hears why the shell didn't take what was kept, and `gaveUp` that it was typed before the shell was ready for it. */
  public constructor(isStarting: () => boolean, write: (keys: string, failed: ((error: unknown) => void) | null) => void, failed: (error: unknown) => void,
    gaveUp: () => void) {
    this.isStarting = isStarting;
    this.write = write;
    this.failed = failed;
    this.gaveUp = gaveUp;
  }

  /** Whether these keys would wait. */
  public holds(keys: string): boolean {
    return this.kept.length > 0 || !this.isOver && StartKeys.countInterrupts(keys) > 0 && this.isStarting();
  }

  /** Types the keys now, or once they are released. `failed` hears why the shell didn't take them; without it the error is thrown, or told of all that was kept. */
  public type(keys: string, failed: ((error: unknown) => void) | null = null): void {
    if (!this.holds(keys)) {
      this.write(keys, failed);
      return;
    }
    const interrupts: number = StartKeys.countInterrupts(keys);
    const isWaiting: boolean = this.kept.length > 0;
    this.kept = [...this.kept, new HeldKeys(keys, failed)];
    if (interrupts > (isWaiting ? 0 : 1))
      this.giveUp();
    else
      this.limit ??= setTimeout(() => this.giveUp(), Resources.startInterruptMilliseconds);
  }

  /** Types what was kept, and keeps nothing from here on: the shell can take an interrupt, or the wait is over. */
  public release(): void {
    const { kept } = this;
    this.drop();
    this.isOver = true;
    if (kept.length > 0)
      this.write(kept.map(t => t.data).join(String.empty), kept.find(t => !Object.isNull(t.failed))?.failed ?? this.failed);
  }

  /** Forgets what was kept: the shell is being closed, and would run what the person left. One that lives on after all is still starting, so a new interrupt waits again. */
  public drop(): void {
    clearTimeout(this.limit ?? undefined);
    this.limit = null;
    this.kept = [];
  }

  private giveUp(): void {
    this.release();
    this.gaveUp();
  }

  /** An interrupt character in a pasted text is text. */
  private static countInterrupts(keys: string): number {
    return keys.replace(Resources.bracketedPastes, String.empty).split(Resources.interruptKey).length - 1;
  }
}
