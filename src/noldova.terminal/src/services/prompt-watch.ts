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

/** Tells whether a terminal asks for a secret, on either of its screens, with the given text read wherever the cursor was placed. */
export class PromptWatch {
  private readonly placement: string;
  private readonly normal: SecretPromptWatch = new SecretPromptWatch();
  private readonly alternate: FullScreenPromptWatch = new FullScreenPromptWatch();

  public constructor(placement: string) {
    this.placement = placement;
  }

  public get isAsking(): boolean {
    return this.normal.isAsking || this.alternate.isAsking;
  }

  public reset(): void {
    this.normal.reset();
    this.alternate.reset();
  }

  public read(piece: StrippedPiece): void {
    const watch: SecretPromptWatch | FullScreenPromptWatch = piece.isAlternate ? this.alternate : this.normal;
    if (!piece.isAlternate)
      this.alternate.reset();
    if (piece.endsLine)
      watch.reset();
    watch.read(piece.lastLine.replaceAll(Resources.placementMark, this.placement));
  }
}
