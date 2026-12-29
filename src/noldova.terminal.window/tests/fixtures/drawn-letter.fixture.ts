/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

/** How much ink a letter's cell holds in each of the screen's pixel rows, from the ground, 0, to its strongest pixel, 1. */
export class DrawnLetter {
  public static readonly mostShift: number = 3;
  private readonly rows: readonly number[];

  public constructor(picture: ImageData, left: number, top: number, width: number, height: number) {
    const ground: number = DrawnLetter.groundOf(picture, left, top, width, height);
    const inks: number[][] = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (__, x) =>
      y === 0 || y >= height - 2 ? 0 : DrawnLetter.difference(picture, ((top + y) * picture.width + left + x) * 4, ground)));
    const most: number = Math.max(1, ...inks.flat());
    this.rows = inks.map(t => t.reduce((sum, ink) => sum + ink / most, 0));
  }

  // Where the color most of the cell has stands: its edges may show what lies below.
  private static groundOf(picture: ImageData, left: number, top: number, width: number, height: number): number {
    const counts: Map<string, number> = new Map<string, number>();
    let ground: number = 0;
    let most: number = 0;
    for (let y: number = top; y < top + height; y++)
      for (let x: number = left; x < left + width; x++) {
        const at: number = (y * picture.width + x) * 4;
        const color: string = picture.data.slice(at, at + 3).join();
        const count: number = (counts.get(color) ?? 0) + 1;
        counts.set(color, count);
        if (count > most)
          [ground, most] = [at, count];
      }
    return ground;
  }

  private static difference(picture: ImageData, at: number, ground: number): number {
    return [0, 1, 2].reduce((sum, t) => sum + Math.abs((picture.data[at + t] ?? 0) - (picture.data[ground + t] ?? 0)), 0);
  }

  /** How many rows the other letter stands lower than this one, by the place where the two fit best. */
  public shiftTo(other: DrawnLetter): number {
    let best: number = 0;
    let least: number = Number.POSITIVE_INFINITY;
    for (let shift: number = -DrawnLetter.mostShift; shift <= DrawnLetter.mostShift; shift++) {
      const miss: number = this.rows.reduce((sum, t, index) => sum + Math.abs(t - (other.rows[index + shift] ?? 0)), 0);
      if (miss < least)
        [best, least] = [shift, miss];
    }
    return best;
  }
}
