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
  /** Composes the characters, also one the cursor was placed within, whose mark then follows it, and joins marks in a row. */
  public static compose(text: string): string {
    return text.replace(Resources.placedCharacterEnds, t => t.replaceAll(Resources.placementMark, String.empty) + Resources.placementMark)
      .normalize().replace(Resources.placementMarks, Resources.placementMark);
  }
}
