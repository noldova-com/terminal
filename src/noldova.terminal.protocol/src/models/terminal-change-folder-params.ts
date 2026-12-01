/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ArgumentException } from "@noldova/context.exceptions";
import type { JsonObject } from "@noldova/context.json";

import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalChangeFolderParams {
  public readonly sessionId: string;
  public readonly folder: string;

  public constructor(sessionId: string, folder: string) {
    ArgumentValidator.requireIdentifier(Resources.sessionIdField, sessionId);
    ArgumentValidator.requireAbsolutePath(Resources.folderField, folder);
    if (Resources.controlCharacters.test(folder))
      throw new ArgumentException(Resources.formatControlCharacter(Resources.valueSubject), Resources.folderField);

    this.sessionId = sessionId;
    this.folder = folder;
  }

  public static fromJson(value: unknown): TerminalChangeFolderParams {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.sessionIdField, Resources.folderField]);
    return reader.create(() => new TerminalChangeFolderParams(
      reader.readNonBlankString(Resources.sessionIdField, Resources.maximumIdentifierLength),
      reader.readNonBlankString(Resources.folderField, Resources.maximumPathLength)));
  }

  public toJson(): JsonObject {
    return { sessionId: this.sessionId, folder: this.folder };
  }
}
