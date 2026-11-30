/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ITerminalListener } from "../interfaces/i-terminal-listener.ts";

export class TerminalListeners {
  private static readonly listening: Map<(() => void)[], ITerminalListener> = new Map<(() => void)[], ITerminalListener>();

  public static add(stops: (() => void)[], events: ITerminalListener): void {
    TerminalListeners.listening.set(stops, events);
  }

  public static stop(stops: (() => void)[]): void {
    TerminalListeners.listening.delete(stops);
    for (const stop of stops.splice(0))
      stop();
  }

  public static detachAll(): void {
    for (const [stops, events] of [...TerminalListeners.listening]) {
      TerminalListeners.stop(stops);
      events.onDetached?.();
    }
  }
}
