/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ITerminalRestartTarget } from "../interfaces/i-terminal-restart-target.ts";
import type { TerminalTabKey } from "../models/terminal-tab-key.ts";

export class TerminalRestartTargets {
  private static readonly targets: Map<string, ITerminalRestartTarget> = new Map<string, ITerminalRestartTarget>();
  private static used: ITerminalRestartTarget | null = null;

  public static add(view: string, instance: string | null, target: ITerminalRestartTarget): () => void {
    const key: string = TerminalRestartTargets.keyOf(view, instance);
    TerminalRestartTargets.targets.set(key, target);
    return () => {
      if (TerminalRestartTargets.targets.get(key) === target)
        TerminalRestartTargets.targets.delete(key);
    };
  }

  public static has(view: string, instance: string | null): boolean {
    return TerminalRestartTargets.targets.has(TerminalRestartTargets.keyOf(view, instance));
  }

  public static find(tab: TerminalTabKey | null): ITerminalRestartTarget | undefined {
    return Object.isNull(tab) ? undefined : TerminalRestartTargets.targets.get(TerminalRestartTargets.keyOf(tab.view, tab.instance));
  }

  public static use(target: ITerminalRestartTarget): void {
    TerminalRestartTargets.used = target;
  }

  /** The tab of the terminal used last, or null when it's closed or in no tab of the given kind. */
  public static usedInstance(view: string): string | null {
    for (const [key, target] of TerminalRestartTargets.targets) {
      const [targetView, instance] = JSON.parse(key) as [string, string | null];
      if (target === TerminalRestartTargets.used && targetView === view)
        return instance;
    }
    return null;
  }

  public static findOrUsed(tab: TerminalTabKey | null): ITerminalRestartTarget | undefined {
    const used: ITerminalRestartTarget | null = TerminalRestartTargets.used;
    if (!Object.isNull(tab) || Object.isNull(used))
      return TerminalRestartTargets.find(tab);
    return [...TerminalRestartTargets.targets.values()].includes(used) ? used : undefined;
  }

  private static keyOf(view: string, instance: string | null): string {
    return JSON.stringify([view, instance]);
  }
}
