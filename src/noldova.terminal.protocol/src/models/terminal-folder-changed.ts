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

export class TerminalFolderChanged {
  public readonly cwd: string | null;
  public readonly followsFolders: boolean;

  public constructor(cwd: string | null, followsFolders: boolean) {
    if (!Object.isNull(cwd))
      ArgumentValidator.requireNonBlank(Resources.cwdField, cwd, Resources.maximumPathLength);
    if (!followsFolders && !Object.isNull(cwd))
      throw new ArgumentException(Resources.formatFolderWithoutFollowing(Resources.valueSubject), Resources.cwdField);

    this.cwd = cwd;
    this.followsFolders = followsFolders;
  }

  public static fromJson(value: unknown): TerminalFolderChanged {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.cwdField, Resources.followsFoldersField]);
    return reader.create(() => new TerminalFolderChanged(
      reader.readNullableNonBlankString(Resources.cwdField, Resources.maximumPathLength),
      reader.readBoolean(Resources.followsFoldersField)));
  }

  public toJson(): JsonObject {
    return { cwd: this.cwd, followsFolders: this.followsFolders };
  }
}
