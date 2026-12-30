/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { JsonReader, type JsonValue } from "@noldova/context.json";

import { Resources } from "../../resources.ts";

export class TerminalTabKey {
  public readonly view: string;
  public readonly instance: string | null;

  private constructor(view: string, instance: string | null) {
    this.view = view;
    this.instance = instance;
  }

  public static fromArguments(commandArguments: JsonValue): TerminalTabKey | null {
    if (!Object.isObject(commandArguments) || Array.isArray(commandArguments))
      return null;
    const reader: JsonReader = JsonReader.fromValue(commandArguments);
    const tab: JsonValue = reader.hasField(Resources.tabArgument) ? reader.readValue(Resources.tabArgument) : null;
    if (!Object.isString(tab))
      return null;
    const [kind, view = String.empty, ...instance] = tab.split(Resources.tabKeySeparator);
    if ((kind !== Resources.viewTabKind && kind !== Resources.documentTabKind) || view === String.empty)
      return null;
    return new TerminalTabKey(view, instance.length === 0 ? null : instance.join(Resources.tabKeySeparator));
  }
}
