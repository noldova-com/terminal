/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ArgumentException } from "@noldova/context.exceptions";
import { JsonException, type JsonObject } from "@noldova/context.json";

import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import { ProtocolReader } from "../services/protocol.reader.ts";
import { TerminalChangedPath } from "./terminal-changed-path.ts";
import { TerminalPathGroup } from "./terminal-path-group.ts";

export class TerminalCommandChanges {
  public readonly entryId: string;
  public readonly folder: string;
  public readonly changes: readonly TerminalChangedPath[];
  public readonly cutChanges: number;
  public readonly tooLarge: TerminalPathGroup;
  public readonly unreadable: TerminalPathGroup;
  public readonly links: TerminalPathGroup;

  public constructor(entryId: string, folder: string, changes: readonly TerminalChangedPath[], cutChanges: number, tooLarge: TerminalPathGroup = TerminalPathGroup.none,
    unreadable: TerminalPathGroup = TerminalPathGroup.none, links: TerminalPathGroup = TerminalPathGroup.none) {
    ArgumentValidator.requireIdentifier(Resources.entryIdField, entryId);
    ArgumentValidator.requireAbsolutePath(Resources.folderField, folder);
    if (changes.length > Resources.maximumCommandChanges)
      throw new ArgumentException(Resources.formatTooManyChanges(Resources.valueSubject, Resources.maximumCommandChanges), Resources.changesField);
    ArgumentValidator.requireIntegerInRange(Resources.cutChangesField, cutChanges, 0, Resources.maximumOffset);

    this.entryId = entryId;
    this.folder = folder;
    this.changes = [...changes];
    this.cutChanges = cutChanges;
    this.tooLarge = tooLarge;
    this.unreadable = unreadable;
    this.links = links;
  }

  public static fromJson(value: unknown): TerminalCommandChanges {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.entryIdField, Resources.folderField, Resources.changesField, Resources.cutChangesField, Resources.tooLargeField,
      Resources.unreadableField, Resources.linksField]);
    const changes: readonly ProtocolReader[] = reader.readObjectArray(Resources.changesField);
    if (changes.length > Resources.maximumCommandChanges)
      throw new JsonException(Resources.formatMoreItemsThan(Resources.maximumCommandChanges), Resources.formatFieldPath(reader.path, Resources.changesField));
    return reader.create(() => new TerminalCommandChanges(
      reader.readNonBlankString(Resources.entryIdField, Resources.maximumIdentifierLength),
      reader.readNonBlankString(Resources.folderField, Resources.maximumPathLength),
      changes.map(t => TerminalChangedPath.fromReader(t)),
      reader.readInteger(Resources.cutChangesField, 0, Resources.maximumOffset),
      TerminalPathGroup.fromReader(reader.readObject(Resources.tooLargeField)),
      TerminalPathGroup.fromReader(reader.readObject(Resources.unreadableField)),
      TerminalPathGroup.fromReader(reader.readObject(Resources.linksField))));
  }

  public toJson(): JsonObject {
    return {
      entryId: this.entryId,
      folder: this.folder,
      changes: this.changes.map(t => t.toJson()),
      cutChanges: this.cutChanges,
      tooLarge: this.tooLarge.toJson(),
      unreadable: this.unreadable.toJson(),
      links: this.links.toJson()
    };
  }
}
