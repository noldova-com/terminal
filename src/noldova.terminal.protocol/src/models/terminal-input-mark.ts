/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonObject } from "@noldova/context.json";

import { TerminalCommandStep } from "../enums/terminal-command-step.ts";
import { TerminalInputEdge } from "../enums/terminal-input-edge.ts";
import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import type { ProtocolReader } from "../services/protocol.reader.ts";
import { TerminalInputStart } from "./terminal-input-start.ts";

export class TerminalInputMark {
  public readonly offset: number;
  public readonly edge: TerminalInputEdge;
  public readonly start: TerminalInputStart | null;
  public readonly step: TerminalCommandStep | null;
  public readonly exitCode: number | null;

  public constructor(offset: number, edge: TerminalInputEdge, start: TerminalInputStart | null = null, step: TerminalCommandStep | null = null,
    exitCode: number | null = null) {
    ArgumentValidator.requireIntegerInRange(Resources.offsetField, offset, 0, Resources.maximumOffset);
    if (!Object.isNull(exitCode))
      ArgumentValidator.requireIntegerInRange(Resources.exitCodeField, exitCode, Resources.minimumExitCode, Resources.maximumExitCode);

    this.offset = offset;
    this.edge = edge;
    this.start = start;
    this.step = step;
    this.exitCode = exitCode;
  }

  public static fromReader(reader: ProtocolReader): TerminalInputMark {
    const rowsAbove: number | undefined = reader.readOptionalInteger(Resources.rowsAboveField, 0, Resources.maximumOffset);
    const step: TerminalCommandStep | null = reader.readOptionalNullableOneOf(Resources.stepField, Object.values(TerminalCommandStep));
    reader.allowOnly([Resources.offsetField, Resources.edgeField,
      ...Object.isUndefined(rowsAbove) ? [] : [Resources.rowsAboveField, Resources.columnField],
      ...Object.isNull(step) ? [] : [Resources.stepField, Resources.exitCodeField]]);
    return reader.create(() => new TerminalInputMark(
      reader.readInteger(Resources.offsetField, 0, Resources.maximumOffset),
      reader.readOneOf(Resources.edgeField, Object.values(TerminalInputEdge)),
      Object.isUndefined(rowsAbove) ? null : new TerminalInputStart(rowsAbove, reader.readInteger(Resources.columnField, 0, Resources.maximumColumns)),
      step,
      Object.isNull(step) ? null : reader.readNullableInteger(Resources.exitCodeField, Resources.minimumExitCode, Resources.maximumExitCode)));
  }

  public toJson(): JsonObject {
    return {
      offset: this.offset,
      edge: this.edge,
      ...Object.isNull(this.start) ? {} : { rowsAbove: this.start.rowsAbove, column: this.start.column },
      ...Object.isNull(this.step) ? {} : { step: this.step, exitCode: this.exitCode }
    };
  }
}
