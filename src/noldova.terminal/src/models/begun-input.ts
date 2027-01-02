/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources } from "@noldova/terminal.protocol";

import type { ShellInput } from "../services/shell-input.ts";
import type { RequestClient } from "./request-client.ts";

/** A long input whose last part hasn't come yet. It belongs to the shell that ran when its first part came. */
export class BegunInput {
  public readonly input: ShellInput;
  public readonly client: RequestClient;
  private parts: string[] = [];
  private length: number = 0;

  public constructor(input: ShellInput, client: RequestClient) {
    this.input = input;
    this.client = client;
  }

  /** The whole input, or null when it is longer than a paste may be. Its parts aren't kept then. */
  public get data(): string | null {
    return this.length > ProtocolResources.maximumPasteLength ? null : this.parts.join(String.empty);
  }

  public add(part: string): void {
    this.length += part.length;
    if (this.length > ProtocolResources.maximumPasteLength)
      this.parts = [];
    else
      this.parts.push(part);
  }
}
