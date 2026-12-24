/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import type { ICompletionFileReader } from "../interfaces/i-completion-file-reader.ts";
import type { IDriveReader } from "../interfaces/i-drive-reader.ts";
import type { IFileSystemReader } from "../interfaces/i-file-system-reader.ts";
import { FolderEntry } from "../models/folder-entry.ts";
import { Resources } from "../resources.ts";

export class LocalFileReader implements ICompletionFileReader {
  private readonly reader: IFileSystemReader;
  private readonly drives: IDriveReader;

  public constructor(reader: IFileSystemReader, drives: IDriveReader) {
    this.reader = reader;
    this.drives = drives;
  }

  public async isProgramAsync(file: string, onUnreadable?: () => void): Promise<boolean> {
    const real: string | null = await this.readRealPathOrNullAsync(file);
    return !Object.isNull(real) && await this.reader.isProgramAsync(real, onUnreadable);
  }

  public async readTextOrNullAsync(file: string, onUnreadable?: () => void): Promise<string | null> {
    const real: string | null = await this.readRealPathOrNullAsync(file);
    return Object.isNull(real) ? null : this.reader.readTextOrNullAsync(real, onUnreadable);
  }

  public async isLinkAsync(file: string, onUnreadable?: () => void): Promise<boolean> {
    const parent: string | null = await this.readRealPathOrNullAsync(path.win32.dirname(file));
    return Object.isNull(parent) || await this.reader.isLinkAsync(path.win32.join(parent, path.win32.basename(file)), onUnreadable);
  }

  public async readEntriesAsync(folder: string, _followsLinks: boolean, onUnreadable?: () => void): Promise<readonly FolderEntry[]> {
    const real: string | null = await this.readRealPathOrNullAsync(folder);
    if (Object.isNull(real))
      return [];
    const listed: FolderEntry[] = [];
    for (const entry of await this.reader.readEntriesAsync(real, false, onUnreadable)) {
      const target: string | null = entry.isLink ? await this.readRealPathOrNullAsync(path.win32.join(real, entry.name)) : null;
      listed.push(Object.isNull(target) ? entry : new FolderEntry(entry.name, await this.reader.isFolderAsync(target), false));
    }
    return listed;
  }

  public async readRealPathOrNullAsync(file: string): Promise<string | null> {
    let current: string | null = this.toLocal(file);
    for (let links: number = 0; !Object.isNull(current) && links <= Resources.maximumFollowedLinks; links++) {
      const next: string | null = await this.followFirstLinkAsync(current);
      if (next === current)
        return current;
      current = Object.isNull(next) ? null : this.toLocal(next);
    }
    return null;
  }

  private async followFirstLinkAsync(file: string): Promise<string | null> {
    let reached: string = path.win32.parse(file).root;
    const parts: readonly string[] = file.slice(reached.length).split(Resources.windowsSeparator).filter(t => t !== String.empty);
    for (const [index, part] of parts.entries()) {
      const target: string | null = await this.reader.readLinkOrNullAsync(path.win32.join(reached, part));
      if (!Object.isNull(target)) {
        const followed: string | null = LocalFileReader.joinTarget(reached, target, parts.slice(index + 1));
        return followed === file ? null : followed;
      }
      reached = path.win32.join(reached, part);
    }
    return file;
  }

  private toLocal(file: string): string | null {
    if (!LocalFileReader.isPlain(file))
      return null;
    const target: string | null = this.drives.readTarget(file.slice(0, Resources.driveLength));
    if (Object.isNull(target))
      return null;
    if (Resources.localVolume.test(target))
      return path.win32.normalize(file);
    if (!target.startsWith(Resources.substitutedDrivePrefix))
      return null;
    const folder: string = target.slice(Resources.substitutedDrivePrefix.length);
    const real: string = path.win32.join(folder, file.slice(Resources.driveLength));
    return LocalFileReader.isPlain(path.win32.join(folder, Resources.windowsSeparator)) &&
      LocalFileReader.isPlain(real) &&
      Resources.localVolume.test(this.drives.readTarget(real.slice(0, Resources.driveLength)) ?? String.empty)
      ? real
      : null;
  }

  private static joinTarget(folder: string, target: string, rest: readonly string[]): string | null {
    if (target === String.empty || Resources.driveRelativePath.test(target))
      return null;
    return path.win32.join(path.win32.resolve(folder, target), ...rest);
  }

  private static isPlain(file: string): boolean {
    return file.length <= Resources.maximumLocalPathLength &&
      Resources.driveRootedPath.test(file) &&
      file
        .slice(Resources.driveLength + 1)
        .split(Resources.windowsSeparator)
        .every(t => !Resources.unsafePathPart.test(t) && !Resources.deviceName.test(t));
  }
}
