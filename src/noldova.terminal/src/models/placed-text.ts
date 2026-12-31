/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../resources.ts";

/** Text with a mark wherever the cursor was placed. */
export class PlacedText {
  /**
   * Composes the characters, also one the cursor was placed within, whose mark then follows it. Blanks and marks in a row become one of them, so it makes no
   * difference how many there are.
   */
  public static compose(text: string): string {
    const composed: string = PlacedText.join(text)
      .replace(Resources.placedCharacterEnds, t => t.replaceAll(Resources.placementMark, String.empty) + Resources.placementMark).normalize();
    return PlacedText.join(composed);
  }

  /** A tab after a mark is one more placement, since it passes over what stands there. */
  private static join(text: string): string {
    return text.replace(Resources.placementsAndBlanks, t => Resources.placements.test(t) ? Resources.placementMark : Resources.blankCell);
  }
}
