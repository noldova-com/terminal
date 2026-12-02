/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { JsonObject } from "@noldova/context.json";

import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import type { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalCommandDescription {
  public readonly name: string;
  public readonly description: string;

  public constructor(name: string, description: string) {
    ArgumentValidator.requireNonBlank(Resources.nameField, name, Resources.maximumSuggestionLength);
    ArgumentValidator.requireNonBlank(Resources.descriptionField, description, Resources.maximumDescriptionLength);

    this.name = name;
    this.description = description;
  }

  public static fromReader(reader: ProtocolReader): TerminalCommandDescription {
    reader.allowOnly([Resources.nameField, Resources.descriptionField]);
    return reader.create(() => new TerminalCommandDescription(
      reader.readNonBlankString(Resources.nameField, Resources.maximumSuggestionLength),
      reader.readNonBlankString(Resources.descriptionField, Resources.maximumDescriptionLength)));
  }

  public toJson(): JsonObject {
    return { name: this.name, description: this.description };
  }
}
