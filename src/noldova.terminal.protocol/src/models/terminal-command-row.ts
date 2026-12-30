/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { JsonObject } from "@noldova/context.json";

import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import type { ProtocolReader } from "../services/protocol.reader.ts";
import { TerminalCommandRecorded } from "./terminal-command-recorded.ts";

export class TerminalCommandRow {
  public readonly rowsAbove: number;
  public readonly recorded: TerminalCommandRecorded;

  public constructor(rowsAbove: number, recorded: TerminalCommandRecorded) {
    ArgumentValidator.requireIntegerInRange(Resources.rowsAboveField, rowsAbove, 0, Resources.maximumOffset);

    this.rowsAbove = rowsAbove;
    this.recorded = recorded;
  }

  public static fromReader(reader: ProtocolReader): TerminalCommandRow {
    reader.allowOnly([Resources.rowsAboveField, Resources.recordedField]);
    const recorded: ProtocolReader = reader.readObject(Resources.recordedField);
    return reader.create(() => new TerminalCommandRow(
      reader.readInteger(Resources.rowsAboveField, 0, Resources.maximumOffset),
      TerminalCommandRecorded.fromReader(recorded)));
  }

  public toJson(): JsonObject {
    return { rowsAbove: this.rowsAbove, recorded: this.recorded.toJson() };
  }
}
