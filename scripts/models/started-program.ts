/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

import "@noldova/context.core";

import { Resources } from "../resources.ts";

/** A program that was started and may still run. */
export class StartedProgram {
  private readonly child: ChildProcess;
  private isOver: boolean = false;

  /** Its exit code, once it has ended. */
  public readonly ended: Promise<number>;

  public constructor(child: ChildProcess) {
    this.child = child;
    this.ended = new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve(code ?? (signal === null ? 1 : Resources.signalExitCode)));
    }).finally(() => {
      this.isOver = true;
    });
    // Whoever waits for the end hears of a failed start; nobody has to wait.
    void this.ended.catch(() => undefined);
  }

  public get hasEnded(): boolean {
    return this.isOver;
  }

  /** Its process id while it runs, so that the id can't be another program's by then. */
  public get processId(): number | null {
    return this.isOver ? null : this.child.pid ?? null;
  }

  /** Its exit code, or null when it still runs after so many milliseconds. */
  public async waitAsync(limit: number): Promise<number | null> {
    const waiting: AbortController = new AbortController();
    try {
      return await Promise.race([this.ended, delay(limit, null, { signal: waiting.signal })]);
    }
    finally {
      waiting.abort();
    }
  }
}
