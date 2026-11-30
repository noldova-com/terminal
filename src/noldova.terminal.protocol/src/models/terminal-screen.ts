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

export class TerminalScreen {
  public readonly sessionId: string;
  public readonly isAlternate: boolean;

  public constructor(sessionId: string, isAlternate: boolean) {
    ArgumentValidator.requireIdentifier(Resources.sessionIdField, sessionId);

    this.sessionId = sessionId;
    this.isAlternate = isAlternate;
  }

  public static fromJson(value: unknown): TerminalScreen {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.sessionIdField, Resources.alternateField]);
    return reader.create(() => new TerminalScreen(
      reader.readNonBlankString(Resources.sessionIdField, Resources.maximumIdentifierLength),
      reader.readBoolean(Resources.alternateField)));
  }

  public toJson(): JsonObject {
    return { sessionId: this.sessionId, alternate: this.isAlternate };
  }
}
