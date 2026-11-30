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

export class TerminalWriteParams {
  public readonly sessionId: string;
  public readonly text: string;
  public readonly isEnter: boolean;

  public constructor(sessionId: string, text: string, isEnter: boolean) {
    ArgumentValidator.requireIdentifier(Resources.sessionIdField, sessionId);
    ArgumentValidator.requireMaximumLength(Resources.textField, text, Resources.maximumInputLength);

    this.sessionId = sessionId;
    this.text = text;
    this.isEnter = isEnter;
  }

  public static fromJson(value: unknown): TerminalWriteParams {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.sessionIdField, Resources.textField, Resources.enterField]);
    return reader.create(() => new TerminalWriteParams(
      reader.readNonBlankString(Resources.sessionIdField, Resources.maximumIdentifierLength),
      reader.readString(Resources.textField, Resources.maximumInputLength),
      reader.readBoolean(Resources.enterField)));
  }

  public toJson(): JsonObject {
    return { sessionId: this.sessionId, text: this.text, enter: this.isEnter };
  }
}
