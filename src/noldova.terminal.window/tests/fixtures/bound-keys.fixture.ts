/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { KeyBinding } from "./key-binding.fixture.ts";

export class BoundKeys {
  private readonly commands: ReadonlyMap<string, string>;

  public constructor(bindings: readonly KeyBinding[]) {
    this.commands = new Map<string, string>(bindings.map(t => [BoundKeys.chordOf(t.key), t.command]));
  }

  public static chordOf(key: KeyboardEventInit): string {
    const modifiers: string = [key.ctrlKey, key.altKey, key.shiftKey, key.metaKey].map(t => t === true ? "1" : "0").join(String.empty);
    return `${modifiers}${key.code ?? String.empty}`;
  }

  public commandOf(event: KeyboardEvent): string | null {
    return this.commands.get(BoundKeys.chordOf(event)) ?? null;
  }
}
