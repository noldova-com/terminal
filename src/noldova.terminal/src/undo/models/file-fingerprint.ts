/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { BigIntStats } from "node:fs";

export class FileFingerprint {
  private static readonly permissionBits: bigint = 0o7777n;

  public readonly size: bigint;
  public readonly modifiedNs: bigint;
  public readonly fileId: bigint;
  public readonly permissions: number;
  /** The disk the file was on when it was looked at; null when that isn't known any more. Its number can change when the disk is taken out and put in again. */
  public readonly device: bigint | null;

  public constructor(size: bigint, modifiedNs: bigint, fileId: bigint, permissions: number, device: bigint | null = null) {
    this.size = size;
    this.modifiedNs = modifiedNs;
    this.fileId = fileId;
    this.permissions = permissions;
    this.device = device;
  }

  public static fromStats(stats: BigIntStats): FileFingerprint {
    return new FileFingerprint(stats.size, stats.mtimeNs, stats.ino, Number(stats.mode & FileFingerprint.permissionBits), stats.dev);
  }

  public equals(other: FileFingerprint | null): boolean {
    return !Object.isNull(other) && other.size === this.size && other.modifiedNs === this.modifiedNs && other.fileId === this.fileId
      && other.permissions === this.permissions;
  }

  /** As {@link equals}, and on the same disk: a file's number says nothing on another one. */
  public isSameFile(other: FileFingerprint): boolean {
    return this.equals(other) && !Object.isNull(this.device) && other.device === this.device;
  }
}
