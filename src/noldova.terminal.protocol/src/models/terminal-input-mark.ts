/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonObject } from "@noldova/context.json";

import { TerminalInputEdge } from "../enums/terminal-input-edge.ts";
import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import type { ProtocolReader } from "../services/protocol.reader.ts";
import { TerminalInputStart } from "./terminal-input-start.ts";

export class TerminalInputMark {
  public readonly offset: number;
  public readonly edge: TerminalInputEdge;
  public readonly start: TerminalInputStart | null;

  public constructor(offset: number, edge: TerminalInputEdge, start: TerminalInputStart | null = null) {
    ArgumentValidator.requireIntegerInRange(Resources.offsetField, offset, 0, Resources.maximumOffset);

    this.offset = offset;
    this.edge = edge;
    this.start = start;
  }

  public static fromReader(reader: ProtocolReader): TerminalInputMark {
    const rowsAbove: number | undefined = reader.readOptionalInteger(Resources.rowsAboveField, 0, Resources.maximumOffset);
    reader.allowOnly(Object.isUndefined(rowsAbove)
      ? [Resources.offsetField, Resources.edgeField]
      : [Resources.offsetField, Resources.edgeField, Resources.rowsAboveField, Resources.columnField]);
    return reader.create(() => new TerminalInputMark(
      reader.readInteger(Resources.offsetField, 0, Resources.maximumOffset),
      reader.readOneOf(Resources.edgeField, Object.values(TerminalInputEdge)),
      Object.isUndefined(rowsAbove) ? null : new TerminalInputStart(rowsAbove, reader.readInteger(Resources.columnField, 0, Resources.maximumColumns))));
  }

  public toJson(): JsonObject {
    return Object.isNull(this.start)
      ? { offset: this.offset, edge: this.edge }
      : { offset: this.offset, edge: this.edge, rowsAbove: this.start.rowsAbove, column: this.start.column };
  }
}
