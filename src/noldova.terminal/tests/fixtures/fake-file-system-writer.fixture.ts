/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IFileSystemWriter } from "../../src/interfaces/i-file-system-writer.ts";
import { MissingFolder } from "./missing-folder.fixture.ts";

export class FakeFileSystemWriter implements IFileSystemWriter {
  public readonly files: Map<string, string> = new Map<string, string>();
  public readonly removed: string[] = [];
  public readonly removedFiles: string[] = [];
  public readonly missingFolders: MissingFolder[] = [];
  public readonly closed: string[] = [];
  public folders: number = 0;
  public keepsModes: boolean = true;
  public hold: Promise<void> | null = null;
  public failure: Error | string | null = null;
  public removalFailure: Error | string | null = null;
  public fileRemovalFailure: Error | string | null = null;
  public writeFailure: Error | string | null = null;
  public missingFolderFailure: Error | string | null = null;
  public missingFolderFailurePath: string = String.empty;
  public writeFailurePath: string = String.empty;

  public nonceFor(environment: Readonly<Record<string, string>> | undefined): string {
    const file: string = (environment?.["NOLDOVA_TERMINAL_NONCE_FILE"] ?? String.empty).replaceAll("\\", "/");
    return [...this.files].find(([t]) => t.replaceAll("\\", "/") === file)?.[1].trim() ?? String.empty;
  }

  public createPrivateFolderAsync(prefix: string): Promise<string> {
    if (!Object.isNull(this.failure))
      return Promise.reject(this.failure);
    this.folders++;
    return Promise.resolve(`${prefix}${this.folders}`);
  }

  public closeFolderAsync(path: string): Promise<boolean> {
    if (!Object.isNull(this.failure))
      return Promise.reject(this.failure);
    this.closed.push(path);
    return Promise.resolve(this.keepsModes);
  }

  public createMissingFolderAsync(path: string, mode: number): Promise<void> {
    this.missingFolders.push(new MissingFolder(path, mode));
    return Object.isNull(this.missingFolderFailure) || !path.includes(this.missingFolderFailurePath) ? Promise.resolve() : Promise.reject(this.missingFolderFailure);
  }

  public async writeTextAsync(path: string, text: string): Promise<void> {
    if (!Object.isNull(this.writeFailure) && path.includes(this.writeFailurePath))
      throw this.writeFailure;
    this.files.set(path, text);
  }

  public async appendTextAsync(path: string, text: string): Promise<void> {
    if (!Object.isNull(this.failure))
      throw this.failure;
    if (!Object.isNull(this.hold))
      await this.hold;
    this.files.set(path, (this.files.get(path) ?? String.empty) + text);
  }

  public removeFileAsync(path: string): Promise<void> {
    if (!Object.isNull(this.fileRemovalFailure))
      return Promise.reject(this.fileRemovalFailure);
    this.removedFiles.push(path);
    return Promise.resolve();
  }

  public removeFolderAsync(path: string): Promise<void> {
    if (!Object.isNull(this.removalFailure))
      return Promise.reject(this.removalFailure);
    this.removed.push(path);
    return Promise.resolve();
  }
}
