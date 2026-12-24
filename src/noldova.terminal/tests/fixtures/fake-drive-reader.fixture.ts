/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IDriveReader } from "../../src/interfaces/i-drive-reader.ts";

export class FakeDriveReader implements IDriveReader {
  public readonly targets: Map<string, string> = new Map<string, string>([["C:", "\\Device\\HarddiskVolume3"]]);

  public readTarget(drive: string): string | null {
    return this.targets.get(drive.toUpperCase()) ?? null;
  }
}
