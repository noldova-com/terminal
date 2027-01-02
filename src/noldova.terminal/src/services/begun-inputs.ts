/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { BegunInput } from "../models/begun-input.ts";
import type { RequestClient } from "../models/request-client.ts";
import type { ShellInput } from "./shell-input.ts";

/**
 * Keeps the parts of a paste that is longer than one request until its last one came, so that the shell gets all of it or nothing, and everything that reads
 * what a person types sees one paste with its start and its end.
 */
export class BegunInputs {
  private readonly begun: Map<string, BegunInput> = new Map<string, BegunInput>();

  /** What a client began to send for a terminal, or null. With it, `begin` isn't asked: the parts go to one shell, whatever became of it meanwhile. */
  public take(sessionId: string, client: RequestClient, data: string, hasMore: boolean, begin: () => ShellInput): BegunInput | null {
    const key: string = `${client.connection} ${client.window} ${client.page} ${sessionId}`;
    const input: BegunInput = this.begun.get(key) ?? new BegunInput(begin(), client);
    input.add(data);
    if (hasMore) {
      this.begun.set(key, input);
      return null;
    }
    this.begun.delete(key);
    return input;
  }

  /** Forgets what a closed window, or a closed connection with all its windows, didn't send to its end. */
  public forget(connection: number, window: number | null): void {
    for (const [key, { client }] of this.begun) {
      if (client.connection === connection && (Object.isNull(window) || client.window === window))
        this.begun.delete(key);
    }
  }
}
