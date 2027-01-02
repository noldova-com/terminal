/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";

import type { JsonValue } from "@noldova/context.json";

import type { IKeepingSettings, SavedValue } from "../../src/interfaces/i-keeping-settings.ts";

/** How a save ends: on the disk, not at all, or on the disk with its answer lost. */
export type SaveEnd = "Saved" | "Failed" | "Lost";

/** The settings in memory and on the disk, whose saves a test can hold back. */
export class FakeKeepingSettings implements IKeepingSettings {
  /** What is in force. */
  public readonly values: Map<string, JsonValue> = new Map<string, JsonValue>();
  /** Lets each read of what is saved fail. */
  public savedFailure: unknown = null;
  /** Runs at each read of what is saved, and can let it fail. */
  public onReadSaved: () => void = () => undefined;
  /** Holds each save back until {@link endSave}. */
  public holdsSaves: boolean = false;
  private readonly onDisk: Map<string, SavedValue> = new Map<string, SavedValue>();
  private readonly waiting: { readonly name: string; readonly value: JsonValue }[] = [];
  private readonly changed: { readonly name: string; readonly listener: (change: { readonly value: JsonValue }) => void }[] = [];
  private readonly saved: { readonly name: string; readonly listener: () => void }[] = [];

  public read(name: string): JsonValue {
    return this.values.get(name) ?? null;
  }

  public readSaved(name: string): SavedValue {
    if (!Object.isNull(this.savedFailure))
      throw this.savedFailure;
    this.onReadSaved();
    return { ...this.savedOf(name), isSaving: this.waiting.some(t => t.name === name) };
  }

  public onChanged(name: string, listener: (change: { readonly value: JsonValue }) => void): void {
    this.changed.push({ name, listener });
  }

  public onSaved(name: string, listener: () => void): void {
    this.saved.push({ name, listener });
  }

  public change(name: string, value: JsonValue): void {
    this.onDisk.set(name, this.savedOf(name));
    this.waiting.push({ name, value });
    this.show(name, value);
    if (!this.holdsSaves)
      this.endSave();
  }

  /** Ends the oldest save that waits. */
  public endSave(end: SaveEnd = "Saved"): void {
    const change = this.waiting.shift();
    if (Object.isUndefined(change))
      throw new Error("No save waits.");
    const { name, value } = change;
    const before: SavedValue = this.savedOf(name);
    if (end !== "Failed" && value !== before.value)
      this.onDisk.set(name, { value, mark: randomUUID(), isSaving: false });
    if (end !== "Saved" && !this.waiting.some(t => t.name === name))
      this.show(name, before.value);
    this.raiseSaved(name);
  }

  public raiseSaved(name: string): void {
    for (const { listener } of this.saved.filter(t => t.name === name))
      listener();
  }

  private show(name: string, value: JsonValue): void {
    const isOther: boolean = this.values.get(name) !== value;
    this.values.set(name, value);
    if (isOther)
      for (const { listener } of this.changed.filter(t => t.name === name))
        listener({ value });
  }

  private savedOf(name: string): SavedValue {
    return this.onDisk.get(name) ?? { value: this.values.get(name) ?? null, mark: null, isSaving: false };
  }
}
