/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { StrippedPiece } from "../models/stripped-piece.ts";
import { Resources } from "../resources.ts";
import { FullScreenPromptWatch } from "./full-screen-prompt-watch.ts";
import { SecretPromptWatch } from "./secret-prompt-watch.ts";

/** Tells whether a terminal asks for a secret, on either of its screens, with the given text read wherever the cursor was placed: none, or a mark. */
export class PromptWatch {
  private readonly placement: string;
  private readonly normal: readonly SecretPromptWatch[] = [
    new SecretPromptWatch(Resources.secretWordPattern, true), new SecretPromptWatch(Resources.placedPlainSecretWordPattern, false)];
  private readonly alternate: FullScreenPromptWatch = new FullScreenPromptWatch();

  public constructor(placement: string) {
    this.placement = placement;
  }

  public get isAsking(): boolean {
    return this.alternate.isAsking || this.normal.some(t => t.isAsking);
  }

  public reset(): void {
    this.alternate.reset();
    for (const watch of this.normal)
      watch.reset();
  }

  public read(piece: StrippedPiece): void {
    if (!piece.isAlternate)
      this.alternate.reset();
    const line: string = piece.lastLine.replaceAll(Resources.placementMark, this.placement);
    for (const watch of piece.isAlternate ? [this.alternate] : this.normal) {
      if (piece.endsLine)
        watch.reset();
      watch.read(line);
    }
  }
}
