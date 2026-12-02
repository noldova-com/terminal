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
import { ProtocolReader } from "../services/protocol.reader.ts";
import { TerminalCommandDescription } from "./terminal-command-description.ts";

export class TerminalCommandDescriptions {
  public readonly items: readonly TerminalCommandDescription[];

  public constructor(items: readonly TerminalCommandDescription[]) {
    if (items.length > Resources.maximumLookedUpCommands)
      throw new ArgumentException(Resources.formatMoreItemsThan(Resources.maximumLookedUpCommands), Resources.itemsField);

    this.items = [...items];
  }

  public static fromJson(value: unknown): TerminalCommandDescriptions {
    const reader: ProtocolReader = ProtocolReader.fromValue(value);
    reader.allowOnly([Resources.itemsField]);
    const items: readonly ProtocolReader[] = reader.readObjectArray(Resources.itemsField);
    if (items.length > Resources.maximumLookedUpCommands) {
      const path: string = Resources.formatFieldPath(reader.path, Resources.itemsField);
      throw new JsonException(Resources.formatMoreItemsThan(Resources.maximumLookedUpCommands), path);
    }
    return reader.create(() => new TerminalCommandDescriptions(items.map(t => TerminalCommandDescription.fromReader(t))));
  }

  public toJson(): JsonObject {
    return { items: this.items.map(t => t.toJson()) };
  }
}
