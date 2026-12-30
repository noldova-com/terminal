/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ICompletionFileReader } from "./i-completion-file-reader.ts";

export interface IFileSystemReader extends ICompletionFileReader {
  isFileAsync(path: string): Promise<boolean>;

  isFolderAsync(path: string): Promise<boolean>;

  readBytesOrNullAsync(path: string): Promise<Uint8Array | null>;

  readFolderNamesAsync(path: string): Promise<readonly string[]>;

  readLinkOrNullAsync(path: string): Promise<string | null>;

  /** The rights of a file or folder, such as `0o700`. */
  readRightsAsync(path: string): Promise<number>;
}
