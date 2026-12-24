/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { FolderEntry } from "../models/folder-entry.ts";

export interface ICompletionFileReader {
  isProgramAsync(path: string, onUnreadable?: () => void): Promise<boolean>;

  readTextOrNullAsync(path: string, onUnreadable?: () => void): Promise<string | null>;

  isLinkAsync(path: string, onUnreadable?: () => void): Promise<boolean>;

  readEntriesAsync(path: string, followsLinks: boolean, onUnreadable?: () => void): Promise<readonly FolderEntry[]>;

  readRealPathOrNullAsync(path: string, onUnreadable?: () => void): Promise<string | null>;
}
