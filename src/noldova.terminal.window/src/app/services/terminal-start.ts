/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalFeature } from "../enums/terminal-feature.ts";

export class TerminalStart {
  private static asked: number = 0;
  private static readonly offers: Set<ReadonlySet<TerminalFeature>> = new Set<ReadonlySet<TerminalFeature>>();

  public static get opensAsDocuments(): boolean {
    return TerminalStart.asked > 0;
  }

  public static openAsDocuments(): () => void {
    TerminalStart.asked++;
    let removed: boolean = false;
    return () => {
      if (removed)
        return;
      removed = true;
      TerminalStart.asked--;
    };
  }

  /** Names features the app wants. An app that names none gets none of them. */
  public static offer(...features: readonly TerminalFeature[]): () => void {
    const offer: ReadonlySet<TerminalFeature> = new Set<TerminalFeature>(features);
    TerminalStart.offers.add(offer);
    return () => void TerminalStart.offers.delete(offer);
  }

  public static has(feature: TerminalFeature): boolean {
    return [...TerminalStart.offers].some(t => t.has(feature));
  }
}
