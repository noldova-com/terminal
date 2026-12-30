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

export class TerminalUndoResult {
  public readonly entryId: string;
  public readonly isUndone: boolean;
  public readonly refusal: string | null;
  public readonly paths: readonly string[];
  public readonly cutPaths: number;
  public readonly keptPaths: readonly string[];
  public readonly unfinishedPaths: readonly string[];
  public readonly cutLeftPaths: number;

  public constructor(entryId: string, isUndone: boolean, refusal: string | null, paths: readonly string[], cutPaths: number, keptPaths: readonly string[] = [],
    unfinishedPaths: readonly string[] = [], cutLeftPaths: number = 0) {
    ArgumentValidator.requireIdentifier(Resources.entryIdField, entryId);
    if (isUndone !== Object.isNull(refusal))
      throw new ArgumentException(Resources.formatRefusalExactlyWhenNotUndone(Resources.valueSubject), Resources.refusalField);
    if (!Object.isNull(refusal))
      ArgumentValidator.requireNonBlank(Resources.refusalField, refusal, Resources.maximumIdentifierLength);
    TerminalUndoResult.requirePaths(Resources.pathsField, paths);
    TerminalUndoResult.requirePaths(Resources.keptPathsField, keptPaths);
    TerminalUndoResult.requirePaths(Resources.unfinishedPathsField, unfinishedPaths);
    ArgumentValidator.requireIntegerInRange(Resources.cutPathsField, cutPaths, 0, Resources.maximumOffset);
    ArgumentValidator.requireIntegerInRange(Resources.cutLeftPathsField, cutLeftPaths, 0, Resources.maximumOffset);

    this.entryId = entryId;
    this.isUndone = isUndone;
    this.refusal = refusal;
    this.paths = [...paths];
    this.cutPaths = cutPaths;
    this.keptPaths = [...keptPaths];
    this.unfinishedPaths = [...unfinishedPaths];
    this.cutLeftPaths = cutLeftPaths;
  }

  public static fromJson(value: unknown): TerminalUndoResult {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.entryIdField, Resources.undoneField, Resources.refusalField, Resources.pathsField, Resources.cutPathsField,
      Resources.keptPathsField, Resources.unfinishedPathsField, Resources.cutLeftPathsField]);
    return reader.create(() => new TerminalUndoResult(
      reader.readNonBlankString(Resources.entryIdField, Resources.maximumIdentifierLength),
      reader.readBoolean(Resources.undoneField),
      reader.readNullableNonBlankString(Resources.refusalField, Resources.maximumIdentifierLength),
      reader.readNonBlankStringArray(Resources.pathsField, Resources.maximumPathLength, Resources.maximumCommandChanges),
      reader.readInteger(Resources.cutPathsField, 0, Resources.maximumOffset),
      reader.readOptionalNonBlankStringArray(Resources.keptPathsField, Resources.maximumPathLength, Resources.maximumCommandChanges),
      reader.readOptionalNonBlankStringArray(Resources.unfinishedPathsField, Resources.maximumPathLength, Resources.maximumCommandChanges),
      reader.readOptionalInteger(Resources.cutLeftPathsField, 0, Resources.maximumOffset) ?? 0));
  }

  public toJson(): JsonObject {
    return {
      entryId: this.entryId, undone: this.isUndone, refusal: this.refusal, paths: [...this.paths], cutPaths: this.cutPaths,
      ...this.keptPaths.length > 0 ? { keptPaths: [...this.keptPaths] } : {},
      ...this.unfinishedPaths.length > 0 ? { unfinishedPaths: [...this.unfinishedPaths] } : {},
      ...this.cutLeftPaths > 0 ? { cutLeftPaths: this.cutLeftPaths } : {}
    };
  }

  private static requirePaths(field: string, paths: readonly string[]): void {
    if (paths.length > Resources.maximumCommandChanges)
      throw new ArgumentException(Resources.formatTooManyPaths(Resources.valueSubject, Resources.maximumCommandChanges), field);
    for (const path of paths)
      ArgumentValidator.requireNonBlank(field, path, Resources.maximumPathLength);
  }
}
