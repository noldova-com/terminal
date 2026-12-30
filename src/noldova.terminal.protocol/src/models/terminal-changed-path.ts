/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { JsonObject } from "@noldova/context.json";

import { TerminalPathChange } from "../enums/terminal-path-change.ts";
import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalChangedPath {
  public readonly path: string;
  public readonly change: TerminalPathChange;

  public constructor(path: string, change: TerminalPathChange) {
    ArgumentValidator.requireAbsolutePath(Resources.pathField, path);
    ArgumentValidator.requireOneOf(Resources.changeField, change, Object.values(TerminalPathChange));

    this.path = path;
    this.change = change;
  }

  public static fromJson(value: unknown): TerminalChangedPath {
    return TerminalChangedPath.fromReader(ProtocolReader.fromValue(value));
  }

  public static fromReader(reader: ProtocolReader): TerminalChangedPath {
    reader.allowOnly([Resources.pathField, Resources.changeField]);
    return reader.create(() => new TerminalChangedPath(
      reader.readNonBlankString(Resources.pathField, Resources.maximumPathLength),
      reader.readOneOf(Resources.changeField, Object.values(TerminalPathChange))));
  }

  public toJson(): JsonObject {
    return { path: this.path, change: this.change };
  }
}
