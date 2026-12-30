/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonObject } from "@noldova/context.json";

import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import type { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalInputPart {
  public readonly line: number;
  public readonly column: number;

  public constructor(line: number, column: number) {
    ArgumentValidator.requireIntegerInRange(Resources.lineField, line, 0, Resources.maximumOffset);
    ArgumentValidator.requireIntegerInRange(Resources.columnField, column, 0, Resources.maximumColumns);

    this.line = line;
    this.column = column;
  }

  public static fromReader(reader: ProtocolReader): TerminalInputPart {
    reader.allowOnly([Resources.lineField, Resources.columnField]);
    return reader.create(() => new TerminalInputPart(
      reader.readInteger(Resources.lineField, 0, Resources.maximumOffset),
      reader.readInteger(Resources.columnField, 0, Resources.maximumColumns)));
  }

  public toJson(): JsonObject {
    return { line: this.line, column: this.column };
  }
}
