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

export class TerminalChangeDiff {
  public readonly before: string | null;
  public readonly after: string | null;
  public readonly isBinary: boolean;
  public readonly isTooLarge: boolean;

  public constructor(before: string | null, after: string | null, isBinary: boolean, isTooLarge: boolean) {
    if (!Object.isNull(before))
      ArgumentValidator.requireMaximumLength(Resources.beforeField, before, Resources.maximumDiffLength);
    if (!Object.isNull(after))
      ArgumentValidator.requireMaximumLength(Resources.afterField, after, Resources.maximumDiffLength);
    if ((isBinary || isTooLarge) && !(Object.isNull(before) && Object.isNull(after)))
      throw new ArgumentException(Resources.formatDiffTextNotShown(Resources.valueSubject), Object.isNull(before) ? Resources.afterField : Resources.beforeField);

    this.before = before;
    this.after = after;
    this.isBinary = isBinary;
    this.isTooLarge = isTooLarge;
  }

  public static fromJson(value: unknown): TerminalChangeDiff {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.beforeField, Resources.afterField, Resources.isBinaryField, Resources.isTooLargeField]);
    return reader.create(() => new TerminalChangeDiff(
      reader.readNullableString(Resources.beforeField, Resources.maximumDiffLength),
      reader.readNullableString(Resources.afterField, Resources.maximumDiffLength),
      reader.readBoolean(Resources.isBinaryField),
      reader.readBoolean(Resources.isTooLargeField)));
  }

  public toJson(): JsonObject {
    return { before: this.before, after: this.after, isBinary: this.isBinary, isTooLarge: this.isTooLarge };
  }
}
