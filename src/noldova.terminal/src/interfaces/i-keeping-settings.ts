/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { JsonValue } from "@noldova/context.json";

/** What is saved of a setting. */
export interface SavedValue {
  readonly value: JsonValue;
  /** Names the last change that was saved, and is another one after each; null when the setting was never changed. */
  readonly mark: string | null;
  /** A change waits to be saved. */
  readonly isSaving: boolean;
}

/** The settings, with what is in force and what is saved. */
export interface IKeepingSettings {
  read(name: string): JsonValue;
  /** Throws when it can't be read. */
  readSaved(name: string): SavedValue;
  onChanged(name: string, listener: (change: { readonly value: JsonValue }) => void): void;
  /** Runs `listener` once a change was saved, or couldn't be. */
  onSaved(name: string, listener: () => void): void;
}
