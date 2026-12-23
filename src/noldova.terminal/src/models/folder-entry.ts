/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class FolderEntry {
  public readonly name: string;
  public readonly isFolder: boolean;
  public readonly isLink: boolean;

  public constructor(name: string, isFolder: boolean, isLink: boolean = false) {
    this.name = name;
    this.isFolder = isFolder;
    this.isLink = isLink;
  }
}
