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

export class TerminalCommandReference {
  public readonly sessionId: string;
  public readonly entryId: string;

  public constructor(sessionId: string, entryId: string) {
    ArgumentValidator.requireIdentifier(Resources.sessionIdField, sessionId);
    ArgumentValidator.requireIdentifier(Resources.entryIdField, entryId);

    this.sessionId = sessionId;
    this.entryId = entryId;
  }

  public static fromJson(value: unknown): TerminalCommandReference {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.sessionIdField, Resources.entryIdField]);
    return reader.create(() => new TerminalCommandReference(
      reader.readNonBlankString(Resources.sessionIdField, Resources.maximumIdentifierLength),
      reader.readNonBlankString(Resources.entryIdField, Resources.maximumIdentifierLength)));
  }

  public toJson(): JsonObject {
    return { sessionId: this.sessionId, entryId: this.entryId };
  }
}
