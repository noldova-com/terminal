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
import type { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalPathGroup {
  public static readonly none: TerminalPathGroup = new TerminalPathGroup(0, null);

  public readonly count: number;
  public readonly path: string | null;

  public constructor(count: number, path: string | null) {
    ArgumentValidator.requireIntegerInRange(Resources.countField, count, 0, Resources.maximumOffset);
    if (!Object.isNull(path))
      ArgumentValidator.requireAbsolutePath(Resources.pathField, path);
    if ((count === 0) !== Object.isNull(path))
      throw new ArgumentException(Resources.formatGroupPath(Resources.valueSubject), Resources.pathField);

    this.count = count;
    this.path = path;
  }

  public static fromReader(reader: ProtocolReader): TerminalPathGroup {
    reader.allowOnly([Resources.countField, Resources.pathField]);
    return reader.create(() => new TerminalPathGroup(
      reader.readInteger(Resources.countField, 0, Resources.maximumOffset),
      reader.readNullableNonBlankString(Resources.pathField, Resources.maximumPathLength)));
  }

  public toJson(): JsonObject {
    return { count: this.count, path: this.path };
  }
}
