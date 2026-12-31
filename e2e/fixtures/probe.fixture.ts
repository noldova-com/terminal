/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from "node:child_process";

/** Runs a program the tests ask something and wait for, which no timer of the tests can end. */
export class Probe {
  private static readonly limit: number = 60_000;

  /** Returns what became of the program, also when it isn't there or fails. One that is still open at the limit is stopped, and `question` names it. */
  public static run(question: string, program: string, args: readonly string[], options: SpawnSyncOptions = {}, limit: number = Probe.limit): SpawnSyncReturns<string> {
    const result: SpawnSyncReturns<string> = spawnSync(program, args, { ...options, encoding: "utf8", timeout: limit, killSignal: "SIGKILL" });
    if (!Object.isUndefined(result.error) && "code" in result.error && result.error.code === "ETIMEDOUT")
      throw new Error(`The tests asked ${question}, and ${program} was still open after ${limit / 1_000} seconds, so its process ${result.pid} was stopped.`);
    return result;
  }
}
