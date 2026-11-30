/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class TerminalListeners {
  private static readonly listening: Map<(() => void)[], () => void> = new Map<(() => void)[], () => void>();

  public static add(stops: (() => void)[], detach: () => void): void {
    TerminalListeners.listening.set(stops, detach);
  }

  public static stop(stops: (() => void)[]): void {
    TerminalListeners.listening.delete(stops);
    for (const stop of stops.splice(0))
      stop();
  }

  public static detachAll(): void {
    for (const [stops, detach] of [...TerminalListeners.listening]) {
      TerminalListeners.stop(stops);
      detach();
    }
  }
}
