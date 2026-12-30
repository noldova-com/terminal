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

export class TerminalChangeDiffParams {
  public readonly sessionId: string;
  public readonly entryId: string;
  public readonly path: string;

  public constructor(sessionId: string, entryId: string, path: string) {
    ArgumentValidator.requireIdentifier(Resources.sessionIdField, sessionId);
    ArgumentValidator.requireIdentifier(Resources.entryIdField, entryId);
    ArgumentValidator.requireAbsolutePath(Resources.pathField, path);

    this.sessionId = sessionId;
    this.entryId = entryId;
    this.path = path;
  }

  public static fromJson(value: unknown): TerminalChangeDiffParams {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.sessionIdField, Resources.entryIdField, Resources.pathField]);
    return reader.create(() => new TerminalChangeDiffParams(
      reader.readNonBlankString(Resources.sessionIdField, Resources.maximumIdentifierLength),
      reader.readNonBlankString(Resources.entryIdField, Resources.maximumIdentifierLength),
      reader.readNonBlankString(Resources.pathField, Resources.maximumPathLength)));
  }

  public toJson(): JsonObject {
    return { sessionId: this.sessionId, entryId: this.entryId, path: this.path };
  }
}
