/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, readdir, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";

import type { IModuleTrash } from "@noldova/desktop.runtime";

export class RemovedFiles {
  private static readonly folderMode: number = 0o700;
  private static readonly idLength: number = 8;
  private static readonly namePrefix: string = "Files removed by undo ";

  private readonly store: string;
  private readonly trash: IModuleTrash;

  public constructor(store: string, trash: IModuleTrash) {
    this.store = store;
    this.trash = trash;
  }

  /** The folder of one undo's files, always the same one for the same undo, so that a later start finds what is in it. */
  public groupOf(undoId: string): string {
    return path.join(this.store, `${RemovedFiles.namePrefix}${undoId.slice(0, RemovedFiles.idLength)}`);
  }

  public pathOf(group: string, relativePath: string): string {
    return path.join(group, relativePath);
  }

  /** Where the given files of an undo are while they're still in the store. One that can't be looked at counts as there. */
  public async strandedAsync(undoId: string, relativePaths: readonly string[]): Promise<readonly string[]> {
    const group: string = this.groupOf(undoId);
    const found: string[] = [];
    for (const relativePath of relativePaths) {
      const file: string = this.pathOf(group, relativePath);
      const isGone: boolean = await lstat(file).then(() => false, (error: unknown) => error instanceof Error && "code" in error && ["ENOENT", "ENOTDIR"].includes(String(error.code)));
      if (!isGone)
        found.push(file);
    }
    return found;
  }

  /** Fails when the file couldn't go into the group and come back, as from another disk. The file itself stays as it is. */
  public async requireReachAsync(group: string, source: string): Promise<void> {
    await mkdir(group, { recursive: true, mode: RemovedFiles.folderMode });
    const probe: string = path.join(group, randomUUID());
    await link(source, probe);
    await rm(probe);
  }

  public async takeAsync(group: string, relativePath: string, source: string): Promise<void> {
    const target: string = this.pathOf(group, relativePath);
    await mkdir(path.dirname(target), { recursive: true, mode: RemovedFiles.folderMode });
    await rename(source, target);
  }

  public async trashAsync(group: string): Promise<void> {
    await this.trash.moveAsync(this.store, path.basename(group));
  }

  /** Sends what earlier undos left to the trash, but not the files of the given ones, which still go back. */
  public async trashLeftoversAsync(unfinishedIds: readonly string[]): Promise<void> {
    const unfinished: ReadonlySet<string> = new Set<string>(unfinishedIds.map(t => path.basename(this.groupOf(t))));
    for (const name of await readdir(this.store).catch(() => []))
      if (!unfinished.has(name) && !await RemovedFiles.removeEmptyAsync(path.join(this.store, name)))
        await this.trash.moveAsync(this.store, name);
  }

  /** Removes a folder that holds no file, also not in its folders, and tells whether it did. */
  private static async removeEmptyAsync(folder: string): Promise<boolean> {
    try {
      for (const entry of await readdir(folder, { withFileTypes: true }))
        if (!entry.isDirectory() || !await RemovedFiles.removeEmptyAsync(path.join(folder, entry.name)))
          return false;
      await rmdir(folder);
      return true;
    }
    catch {
      return false;
    }
  }
}
