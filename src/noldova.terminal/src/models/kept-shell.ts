/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ShellRecord } from "./shell-record.ts";
import type { KeptOutput, ReplayPlace } from "../services/kept-output.ts";

/** A shell a terminal shows, with its record and the terminal host it was found in. Only {@link KeptShells} changes it. */
export class KeptShell {
  public record: ShellRecord;
  /** The host that said it has the shell; null until one did. What is saved of the shell can be changed only with it, see ShellRecords. */
  public hostId: string | null;
  /** What keeps its text; null while the settings keep none. */
  public output: KeptOutput | null = null;
  /** It goes on without the app, by all that is known. */
  public livesOn: boolean;
  /** Its start was asked for and isn't over. */
  public isStarting: boolean = false;
  /** Where its playback goes on with what is saved of it. */
  public replay: ReplayPlace = { start: 0, isFound: false, counted: 0 };
  /** No terminal shows it yet. */
  public isNew: boolean;

  public constructor(record: ShellRecord, hostId: string | null) {
    this.record = record;
    this.hostId = hostId;
    this.isNew = Object.isNull(hostId);
    this.livesOn = !Object.isNull(hostId);
  }
}
