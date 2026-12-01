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

import { TerminalRunOutcome } from "../enums/terminal-run-outcome.ts";
import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalFolderChanged {
  public readonly cwd: string | null;
  public readonly followsFolders: boolean;
  public readonly notTyped: TerminalRunOutcome | null;

  public constructor(cwd: string | null, followsFolders: boolean, notTyped: TerminalRunOutcome | null = null) {
    if (!Object.isNull(cwd))
      ArgumentValidator.requireNonBlank(Resources.cwdField, cwd, Resources.maximumPathLength);
    if (!followsFolders && !Object.isNull(cwd))
      throw new ArgumentException(Resources.formatFolderWithoutFollowing(Resources.valueSubject), Resources.cwdField);
    if (!Object.isNull(notTyped)) {
      ArgumentValidator.requireOneOf(Resources.notTypedField, notTyped, Resources.folderNotTypedOutcomes);
      if (!followsFolders || !Object.isNull(cwd))
        throw new ArgumentException(Resources.formatNotTypedWithFolder(Resources.valueSubject), Resources.notTypedField);
    }

    this.cwd = cwd;
    this.followsFolders = followsFolders;
    this.notTyped = notTyped;
  }

  public static fromJson(value: unknown): TerminalFolderChanged {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.cwdField, Resources.followsFoldersField, Resources.notTypedField]);
    return reader.create(() => new TerminalFolderChanged(
      reader.readNullableNonBlankString(Resources.cwdField, Resources.maximumPathLength),
      reader.readBoolean(Resources.followsFoldersField),
      reader.readOptionalNullableOneOf(Resources.notTypedField, Resources.folderNotTypedOutcomes)));
  }

  public toJson(): JsonObject {
    return { cwd: this.cwd, followsFolders: this.followsFolders, notTyped: this.notTyped };
  }
}
