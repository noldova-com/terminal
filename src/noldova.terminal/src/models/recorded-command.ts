/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class RecordedCommand {
  public readonly sessionId: string;
  public readonly folder: string;
  public readonly offset: number;
  public command: string;

  public constructor(sessionId: string, folder: string, offset: number, command: string) {
    this.sessionId = sessionId;
    this.folder = folder;
    this.offset = offset;
    this.command = command;
  }
}
