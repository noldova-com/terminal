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
import { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalCommandStart {
  public readonly sessionId: string;
  public readonly offset: number;
  public readonly enteredAt: number;
  public readonly command: string | null;

  public constructor(sessionId: string, offset: number, enteredAt: number, command: string | null) {
    ArgumentValidator.requireIdentifier(Resources.sessionIdField, sessionId);
    ArgumentValidator.requireIntegerInRange(Resources.offsetField, offset, 0, Resources.maximumOffset);
    ArgumentValidator.requireIntegerInRange(Resources.enteredAtField, enteredAt, 0, Resources.maximumOffset);
    if (!Object.isNull(command))
      ArgumentValidator.requireMaximumLength(Resources.commandField, command, Resources.maximumInputLength);

    this.sessionId = sessionId;
    this.offset = offset;
    this.enteredAt = enteredAt;
    this.command = command;
  }

  public static fromJson(value: unknown): TerminalCommandStart {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.sessionIdField, Resources.offsetField, Resources.enteredAtField, Resources.commandField]);
    return reader.create(() => new TerminalCommandStart(
      reader.readNonBlankString(Resources.sessionIdField, Resources.maximumIdentifierLength),
      reader.readInteger(Resources.offsetField, 0, Resources.maximumOffset),
      reader.readInteger(Resources.enteredAtField, 0, Resources.maximumOffset),
      reader.readNullableString(Resources.commandField, Resources.maximumInputLength)));
  }

  public toJson(): JsonObject {
    return { sessionId: this.sessionId, offset: this.offset, enteredAt: this.enteredAt, command: this.command };
  }
}
