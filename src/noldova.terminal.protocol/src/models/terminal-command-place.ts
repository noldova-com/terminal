/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonObject } from "@noldova/context.json";

import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import type { ProtocolReader } from "../services/protocol.reader.ts";
import { TerminalInputPart } from "./terminal-input-part.ts";

export class TerminalCommandPlace {
  public readonly commandId: number;
  public readonly row: number;
  public readonly hasEnded: boolean;
  public readonly exitCode: number | null;
  public readonly parts: readonly TerminalInputPart[];
  public readonly rightPrompt: number | null;
  public readonly text: string | null;

  public constructor(commandId: number, row: number, hasEnded: boolean, exitCode: number | null, parts: readonly TerminalInputPart[] = [], rightPrompt: number | null = null,
    text: string | null = null) {
    ArgumentValidator.requireIntegerInRange(Resources.commandIdField, commandId, 0, Resources.maximumOffset);
    ArgumentValidator.requireIntegerInRange(Resources.rowField, row, 0, Resources.maximumOffset);
    if (!Object.isNull(exitCode))
      ArgumentValidator.requireIntegerInRange(Resources.exitCodeField, exitCode, Resources.minimumExitCode, Resources.maximumExitCode);
    if (!Object.isNull(rightPrompt))
      ArgumentValidator.requireIntegerInRange(Resources.rightPromptField, rightPrompt, 0, Resources.maximumColumns);
    if (!Object.isNull(text))
      ArgumentValidator.requireMaximumLength(Resources.textField, text, Resources.maximumSuggestionLength);

    this.commandId = commandId;
    this.row = row;
    this.hasEnded = hasEnded;
    this.exitCode = exitCode;
    this.parts = [...parts];
    this.rightPrompt = rightPrompt;
    this.text = text;
  }

  public static fromReader(reader: ProtocolReader): TerminalCommandPlace {
    reader.allowOnly([Resources.commandIdField, Resources.rowField, Resources.hasEndedField, Resources.exitCodeField, Resources.partsField, Resources.rightPromptField, Resources.textField]);
    return reader.create(() => new TerminalCommandPlace(
      reader.readInteger(Resources.commandIdField, 0, Resources.maximumOffset),
      reader.readInteger(Resources.rowField, 0, Resources.maximumOffset),
      reader.readBoolean(Resources.hasEndedField),
      reader.readNullableInteger(Resources.exitCodeField, Resources.minimumExitCode, Resources.maximumExitCode),
      reader.readOptionalObjectArray(Resources.partsField).map(t => TerminalInputPart.fromReader(t)),
      reader.readOptionalInteger(Resources.rightPromptField, 0, Resources.maximumColumns) ?? null,
      reader.readOptionalString(Resources.textField, Resources.maximumSuggestionLength) ?? null));
  }

  /** The places of a message that leaves the field out when it has none. */
  public static listFrom(reader: ProtocolReader): readonly TerminalCommandPlace[] {
    return reader.readOptionalObjectArray(Resources.placesField).map(t => TerminalCommandPlace.fromReader(t));
  }

  public static listToJson(places: readonly TerminalCommandPlace[]): JsonObject {
    return places.length === 0 ? {} : { places: places.map(t => t.toJson()) };
  }

  public toJson(): JsonObject {
    return {
      commandId: this.commandId,
      row: this.row,
      hasEnded: this.hasEnded,
      exitCode: this.exitCode,
      ...this.parts.length === 0 ? {} : { parts: this.parts.map(t => t.toJson()) },
      ...Object.isNull(this.rightPrompt) ? {} : { rightPrompt: this.rightPrompt },
      ...Object.isNull(this.text) ? {} : { text: this.text }
    };
  }
}
