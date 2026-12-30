/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { FileFingerprint } from "./file-fingerprint.ts";

/** A file as it was when its bytes were read, and the name Git gives those bytes. */
export class HeldContent {
  public readonly fingerprint: FileFingerprint;
  public readonly objectId: string;

  public constructor(fingerprint: FileFingerprint, objectId: string) {
    this.fingerprint = fingerprint;
    this.objectId = objectId;
  }
}
