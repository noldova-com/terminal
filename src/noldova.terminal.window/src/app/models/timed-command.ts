/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class TimedCommand {
  public command: string;
  public readonly startedAt: number;
  public isFullScreen: boolean = false;
  public countsFrom: number;

  public constructor(command: string, startedAt: number) {
    this.command = command;
    this.startedAt = startedAt;
    this.countsFrom = startedAt;
  }
}
