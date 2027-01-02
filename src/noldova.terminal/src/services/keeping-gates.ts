/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IKeepingSettings, SavedValue } from "../interfaces/i-keeping-settings.ts";
import { Resources } from "../resources.ts";

/** What the settings say of the text of one kind of shell. */
export interface KeepingState {
  /** The settings keep it by what is saved, and by what waits to be saved too. */
  readonly isWanted: boolean;
  /** The saved values keep it. */
  readonly isSavedWanted: boolean;
  /** The settings don't keep it now, as far as anybody can tell. While a change waits, or what is saved can't be read, their values in memory say so. */
  readonly isOff: boolean;
  /** A change waits to be saved, or what is saved can't be read. Until that is over, nothing is kept or replaced, and only a clear removes anything. */
  readonly isWaiting: boolean;
  /** Names the changes of the settings that are in force; null while that can't be read. A text or a shell that has another one is from before a change. */
  readonly marks: string | null;
}

/** Reads from the settings whether the terminals' text is kept: that of this computer, and that of other machines, which needs one setting more. */
export class KeepingGates {
  private static readonly ended: Error = new Error("the app ends");
  private static readonly names: readonly string[] = [Resources.restoreTerminalsSetting, Resources.keepOutputSetting];

  private readonly settings: IKeepingSettings;
  private readonly log: (message: string) => void;
  private readonly waiting: Set<PromiseWithResolvers<void>> = new Set<PromiseWithResolvers<void>>();
  private isListening: boolean = false;
  private hasFailed: boolean = false;
  private isStopped: boolean = false;

  public constructor(settings: IKeepingSettings, log: (message: string) => void) {
    this.settings = settings;
    this.log = log;
  }

  /**
   * Runs `onOff` at the moment somebody turns keeping off, for this computer or for other machines: the change itself says so, whatever can be read or saved then. Runs
   * `onSaved` once a change was saved or couldn't be.
   */
  public follow(onOff: (isRemote: boolean) => void, onSaved: () => void): void {
    for (const name of KeepingGates.namesOf(true)) {
      this.settings.onChanged(name, ({ value }) => {
        if (!KeepingGates.keeps(name, value))
          for (const isRemote of [false, true])
            if (KeepingGates.namesOf(isRemote).includes(name))
              onOff(isRemote);
      });
      this.settings.onSaved(name, onSaved);
    }
  }

  /** Waits until no change waits to be saved. Rejects when what is saved can't be read, or the app ends. */
  public async settledAsync(): Promise<void> {
    if (!this.isListening)
      for (const name of KeepingGates.namesOf(true))
        this.settings.onSaved(name, () => this.release());
    this.isListening = true;
    while (KeepingGates.namesOf(true).some(t => this.settings.readSaved(t).isSaving)) {
      if (this.isStopped)
        throw KeepingGates.ended;
      const waiting: PromiseWithResolvers<void> = Promise.withResolvers<void>();
      this.waiting.add(waiting);
      await waiting.promise;
    }
  }

  /** The app ends: who waits now or later for a change is rejected. */
  public stop(): void {
    this.isStopped = true;
    for (const { reject } of this.waiting)
      reject(KeepingGates.ended);
    this.waiting.clear();
  }

  private release(): void {
    for (const { resolve } of this.waiting)
      resolve();
    this.waiting.clear();
  }

  public read(isRemote: boolean): KeepingState {
    const names: readonly string[] = KeepingGates.namesOf(isRemote);
    let isKept: boolean = false;
    try {
      isKept = names.every(t => KeepingGates.keeps(t, this.settings.read(t)));
      const saved: readonly SavedValue[] = names.map(t => this.settings.readSaved(t));
      const isSavedWanted: boolean = names.every((t, index) => KeepingGates.keeps(t, saved[index]!.value));
      const isWaiting: boolean = saved.some(t => t.isSaving);
      // Once nothing waits, only what is saved counts: after a save whose answer was lost, the setting in memory can be another one.
      return { isWanted: isSavedWanted && (!isWaiting || isKept), isSavedWanted, isOff: isWaiting ? !isKept : !isSavedWanted, isWaiting, marks: JSON.stringify(saved.map(t => t.mark)) };
    }
    catch (error: unknown) {
      if (!this.hasFailed)
        this.log(`Whether the terminals' text is kept can't be read, so none is shown, and only a clear changes any: ${String(error)}`);
      this.hasFailed = true;
      return { isWanted: false, isSavedWanted: false, isOff: !isKept, isWaiting: true, marks: null };
    }
  }

  private static namesOf(isRemote: boolean): readonly string[] {
    return isRemote ? [...KeepingGates.names, Resources.keepSshOutputSetting] : KeepingGates.names;
  }

  /** The text of another machine is kept only when the person wants that too. */
  private static keeps(name: string, value: unknown): boolean {
    return name === Resources.keepSshOutputSetting ? value === true : value !== false;
  }
}
