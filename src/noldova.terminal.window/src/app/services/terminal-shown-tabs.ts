/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { computed, signal, untracked, type Signal, type WritableSignal } from "@angular/core";

export class TerminalShownTabs {
  private static readonly tabs: Map<string, WritableSignal<Signal<boolean> | null>> = new Map<string, WritableSignal<Signal<boolean> | null>>();

  public static add(sessionId: string, shown: Signal<boolean>): () => void {
    const tab: WritableSignal<Signal<boolean> | null> = TerminalShownTabs.tabOf(sessionId);
    tab.set(shown);
    return () => {
      if (untracked(tab) === shown)
        tab.set(null);
    };
  }

  public static of(sessionId: string): Signal<boolean> {
    const tab: WritableSignal<Signal<boolean> | null> = TerminalShownTabs.tabOf(sessionId);
    return computed(() => tab()?.() ?? false);
  }

  public static forget(sessionId: string): void {
    TerminalShownTabs.tabs.delete(sessionId);
  }

  private static tabOf(sessionId: string): WritableSignal<Signal<boolean> | null> {
    let tab: WritableSignal<Signal<boolean> | null> | undefined = TerminalShownTabs.tabs.get(sessionId);
    if (Object.isUndefined(tab)) {
      tab = signal<Signal<boolean> | null>(null);
      TerminalShownTabs.tabs.set(sessionId, tab);
    }
    return tab;
  }
}
