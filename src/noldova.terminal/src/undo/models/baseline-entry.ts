/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { FileFingerprint } from "./file-fingerprint.ts";
import type { SnapshotBlob } from "./snapshot-blob.ts";

export class BaselineEntry {
  private static readonly racyNs: bigint = 2_000_000_000n;
  private static readonly nsPerMillisecond: bigint = 1_000_000n;

  public readonly fingerprint: FileFingerprint;
  public readonly blob: SnapshotBlob;
  public readonly keptAtNs: bigint;

  public constructor(fingerprint: FileFingerprint, blob: SnapshotBlob, keptAtNs: bigint) {
    this.fingerprint = fingerprint;
    this.blob = blob;
    this.keptAtNs = keptAtNs;
  }

  public get isRacy(): boolean {
    return this.isRacyAt(this.keptAtNs);
  }

  public static nowNs(): bigint {
    return BigInt(Date.now()) * BaselineEntry.nsPerMillisecond;
  }

  public isRacyAt(readAtNs: bigint): boolean {
    return this.fingerprint.modifiedNs + BaselineEntry.racyNs >= readAtNs;
  }
}
