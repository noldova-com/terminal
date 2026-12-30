/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ArgumentException } from "@noldova/context.exceptions";
import type { JsonObject } from "@noldova/context.json";

import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalCommandRecorded {
  public readonly sessionId: string;
  public readonly offset: number;
  public readonly entryId: string;
  public readonly isUndoable: boolean;
  public readonly reasons: readonly string[];
  public readonly changeCount: number;
  public readonly isUndone: boolean;
  public readonly command: string;

  public constructor(sessionId: string, offset: number, entryId: string, isUndoable: boolean, reasons: readonly string[], changeCount: number,
    isUndone: boolean = false, command: string = "") {
    ArgumentValidator.requireIdentifier(Resources.sessionIdField, sessionId);
    ArgumentValidator.requireIntegerInRange(Resources.offsetField, offset, 0, Resources.maximumOffset);
    ArgumentValidator.requireIdentifier(Resources.entryIdField, entryId);
    if (reasons.length > Resources.maximumReasons)
      throw new ArgumentException(Resources.formatTooManyReasons(Resources.valueSubject, Resources.maximumReasons), Resources.reasonsField);
    for (const reason of reasons)
      ArgumentValidator.requireNonBlank(Resources.reasonsField, reason, Resources.maximumIdentifierLength);
    if (isUndoable && reasons.length > 0)
      throw new ArgumentException(Resources.formatUndoableWithReasons(Resources.valueSubject), Resources.reasonsField);
    ArgumentValidator.requireIntegerInRange(Resources.changeCountField, changeCount, 0, Resources.maximumOffset);
    if (isUndone && (isUndoable || reasons.length > 0))
      throw new ArgumentException(Resources.formatUndoneUndoable(Resources.valueSubject), Resources.isUndoneField);
    ArgumentValidator.requireMaximumLength(Resources.commandField, command, Resources.maximumInputLength);

    this.sessionId = sessionId;
    this.offset = offset;
    this.entryId = entryId;
    this.isUndoable = isUndoable;
    this.reasons = [...reasons];
    this.changeCount = changeCount;
    this.isUndone = isUndone;
    this.command = command;
  }

  public static fromJson(value: unknown): TerminalCommandRecorded {
    return TerminalCommandRecorded.fromReader(ProtocolReader.fromValue(value));
  }

  public static fromReader(reader: ProtocolReader): TerminalCommandRecorded {
    reader.allowOnly([Resources.sessionIdField, Resources.offsetField, Resources.entryIdField, Resources.isUndoableField, Resources.reasonsField,
      Resources.changeCountField, Resources.isUndoneField, Resources.commandField]);
    return reader.create(() => new TerminalCommandRecorded(
      reader.readNonBlankString(Resources.sessionIdField, Resources.maximumIdentifierLength),
      reader.readInteger(Resources.offsetField, 0, Resources.maximumOffset),
      reader.readNonBlankString(Resources.entryIdField, Resources.maximumIdentifierLength),
      reader.readBoolean(Resources.isUndoableField),
      reader.readNonBlankStringArray(Resources.reasonsField, Resources.maximumIdentifierLength, Resources.maximumReasons),
      reader.readInteger(Resources.changeCountField, 0, Resources.maximumOffset),
      reader.readBoolean(Resources.isUndoneField),
      reader.readString(Resources.commandField, Resources.maximumInputLength)));
  }

  public toJson(): JsonObject {
    return {
      sessionId: this.sessionId,
      offset: this.offset,
      entryId: this.entryId,
      isUndoable: this.isUndoable,
      reasons: [...this.reasons],
      changeCount: this.changeCount,
      isUndone: this.isUndone,
      command: this.command
    };
  }
}
