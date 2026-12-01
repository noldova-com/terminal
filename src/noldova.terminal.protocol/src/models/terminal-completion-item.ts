/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { JsonObject } from "@noldova/context.json";

import { TerminalCompletionKind } from "../enums/terminal-completion-kind.ts";
import { Resources } from "../resources.ts";
import { ArgumentValidator } from "../services/argument.validator.ts";
import { ProtocolReader } from "../services/protocol.reader.ts";

export class TerminalCompletionItem {
  public readonly text: string;
  public readonly label: string;
  public readonly kind: TerminalCompletionKind;
  public readonly description: string | null;

  public constructor(text: string, label: string, kind: TerminalCompletionKind, description: string | null = null) {
    ArgumentValidator.requireNonBlank(Resources.textField, text, Resources.maximumPathLength);
    ArgumentValidator.requireCommand(Resources.textField, text);
    ArgumentValidator.requireNonBlank(Resources.labelField, label, Resources.maximumPathLength);
    if (!Object.isNull(description))
      ArgumentValidator.requireNonBlank(Resources.descriptionField, description, Resources.maximumDescriptionLength);

    this.text = text;
    this.label = label;
    this.kind = kind;
    this.description = description;
  }

  public static fromReader(reader: ProtocolReader): TerminalCompletionItem {
    reader.allowOnly([Resources.textField, Resources.labelField, Resources.kindField, Resources.descriptionField]);
    return reader.create(() => new TerminalCompletionItem(
      reader.readNonBlankString(Resources.textField, Resources.maximumPathLength),
      reader.readNonBlankString(Resources.labelField, Resources.maximumPathLength),
      reader.readOneOf(Resources.kindField, Object.values(TerminalCompletionKind)),
      reader.readOptionalNullableString(Resources.descriptionField, Resources.maximumDescriptionLength)));
  }

  public toJson(): JsonObject {
    return Object.isNull(this.description)
      ? { text: this.text, label: this.label, kind: this.kind }
      : { text: this.text, label: this.label, kind: this.kind, description: this.description };
  }
}
