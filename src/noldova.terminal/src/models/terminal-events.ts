/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { EventChannel } from "@noldova/desktop.runtime";

export class TerminalEvents {
  public readonly output: EventChannel;
  public readonly exited: EventChannel;
  public readonly restarted: EventChannel;
  public readonly titleChanged: EventChannel;
  public readonly cwdChanged: EventChannel;
  public readonly detached: EventChannel;
  public readonly closed: EventChannel;
  public readonly opened: EventChannel;
  public readonly launchCommandEnded: EventChannel;
  public readonly runOpened: EventChannel;
  public readonly runEnded: EventChannel;
  public readonly renamed: EventChannel;
  public readonly moved: EventChannel;
  public readonly commandAdded: EventChannel;
  public readonly commandRecorded: EventChannel;
  public readonly commandStarted: EventChannel;
  public readonly outputStarted: EventChannel;
  public readonly outputPrinted: EventChannel;
  public readonly commandEnded: EventChannel;
  public readonly promptStarted: EventChannel;
  public readonly screenChanged: EventChannel;
  public readonly shellsChanged: EventChannel;

  public constructor(output: EventChannel, exited: EventChannel, restarted: EventChannel, titleChanged: EventChannel, cwdChanged: EventChannel,
    detached: EventChannel, closed: EventChannel, opened: EventChannel, launchCommandEnded: EventChannel, runOpened: EventChannel,
    runEnded: EventChannel, renamed: EventChannel, moved: EventChannel, commandAdded: EventChannel, commandRecorded: EventChannel,
    commandStarted: EventChannel, outputStarted: EventChannel, outputPrinted: EventChannel, commandEnded: EventChannel, promptStarted: EventChannel,
    screenChanged: EventChannel, shellsChanged: EventChannel) {
    this.output = output;
    this.exited = exited;
    this.restarted = restarted;
    this.titleChanged = titleChanged;
    this.cwdChanged = cwdChanged;
    this.detached = detached;
    this.closed = closed;
    this.opened = opened;
    this.launchCommandEnded = launchCommandEnded;
    this.runOpened = runOpened;
    this.runEnded = runEnded;
    this.renamed = renamed;
    this.moved = moved;
    this.commandAdded = commandAdded;
    this.commandRecorded = commandRecorded;
    this.commandStarted = commandStarted;
    this.outputStarted = outputStarted;
    this.outputPrinted = outputPrinted;
    this.commandEnded = commandEnded;
    this.promptStarted = promptStarted;
    this.screenChanged = screenChanged;
    this.shellsChanged = shellsChanged;
  }
}
