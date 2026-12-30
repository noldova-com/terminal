/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { basename, dirname, win32 } from "node:path";

import type { IFileSystemReader } from "../../src/interfaces/i-file-system-reader.ts";
import { FolderEntry } from "../../src/models/folder-entry.ts";

export class FakeFileSystemReader implements IFileSystemReader {
  public readonly files: Map<string, string> = new Map<string, string>();
  public readonly bytes: Map<string, Uint8Array> = new Map<string, Uint8Array>();
  public readonly folders: Set<string> = new Set<string>();
  public readonly aliases: Set<string> = new Set<string>();
  public readonly links: Map<string, boolean> = new Map<string, boolean>();
  public readonly linkTargets: Map<string, string> = new Map<string, string>();
  public refusesTargets: boolean = false;
  public refusesAll: boolean = false;
  public readonly realPaths: Map<string, string> = new Map<string, string>();
  public readonly realPathFailures: Map<string, Error> = new Map<string, Error>();
  public rights: number = 0o700;
  public hold: Promise<void> | null = null;
  public readonly held: PromiseWithResolvers<void> = Promise.withResolvers<void>();
  public readonly stalled: Map<string, Promise<void>> = new Map<string, Promise<void>>();
  public readonly stalledLinkChecks: Map<string, Promise<void>> = new Map<string, Promise<void>>();
  public readonly unreadable: Set<string> = new Set<string>();
  public readonly listed: string[] = [];
  public readonly resolved: string[] = [];

  public async readRightsAsync(): Promise<number> {
    return this.rights;
  }

  public async isFileAsync(path: string): Promise<boolean> {
    return this.files.has(path);
  }

  public async isProgramAsync(path: string, onUnreadable?: () => void): Promise<boolean> {
    await this.stalled.get(path);
    if (this.isUnreadable(path, onUnreadable))
      return false;
    return this.files.has(path) || this.aliases.has(path);
  }

  public async isFolderAsync(path: string): Promise<boolean> {
    if (!Object.isNull(this.hold)) {
      this.held.resolve();
      await this.hold;
    }
    return this.folders.has(path);
  }

  public async isLinkAsync(path: string): Promise<boolean> {
    const isLink: boolean = this.links.has(path);
    await this.stalledLinkChecks.get(path);
    return isLink;
  }

  public async readLinkOrNullAsync(path: string): Promise<string | null> {
    this.checkTarget(path.slice(0, path.lastIndexOf("\\")));
    return this.linkTargets.get(path) ?? null;
  }

  public async readTextOrNullAsync(path: string, onUnreadable?: () => void): Promise<string | null> {
    this.checkTarget(path);
    this.listed.push(path);
    const stall: Promise<void> | undefined = this.stalled.get(path);
    if (!Object.isUndefined(stall))
      await stall;
    if (this.isUnreadable(path, onUnreadable))
      return null;
    return this.files.get(path) ?? null;
  }

  public async readBytesOrNullAsync(path: string): Promise<Uint8Array | null> {
    return this.bytes.get(path) ?? null;
  }

  public async readFolderNamesAsync(path: string): Promise<readonly string[]> {
    return [...this.folders].filter(t => dirname(t) === path).map(t => basename(t));
  }

  public async readEntriesAsync(path: string, followsLinks: boolean, onUnreadable?: () => void): Promise<readonly FolderEntry[]> {
    this.checkTarget(path);
    this.listed.push(path);
    const stall: Promise<void> | undefined = this.stalled.get(path);
    if (!Object.isUndefined(stall))
      await stall;
    if (this.isUnreadable(path, onUnreadable))
      return [];
    const links: readonly string[] = [...this.links.keys()].filter(t => this.parentOf(t) === path);
    if (followsLinks)
      for (const link of links)
        this.checkTarget(link);
    return [
      ...links.map(t => followsLinks ? new FolderEntry(this.nameOf(t), this.links.get(t) === true) : new FolderEntry(this.nameOf(t), false, true)),
      ...[...this.folders].filter(t => this.parentOf(t) === path).map(t => new FolderEntry(this.nameOf(t), true)),
      ...[...this.files.keys(), ...this.aliases].filter(t => this.parentOf(t) === path).map(t => new FolderEntry(this.nameOf(t), false))
    ];
  }

  public async readRealPathOrNullAsync(path: string): Promise<string | null> {
    this.resolved.push(path);
    const stall: Promise<void> | undefined = this.stalled.get(path);
    if (!Object.isUndefined(stall))
      await stall;
    const failure: Error | undefined = this.realPathFailures.get(path);
    if (!Object.isUndefined(failure))
      throw failure;
    return this.realPaths.get(path) ?? null;
  }

  private isUnreadable(path: string, onUnreadable?: () => void): boolean {
    const isUnreadable: boolean = this.unreadable.has(path);
    if (isUnreadable)
      onUnreadable?.();
    return isUnreadable;
  }

  private checkTarget(path: string): void {
    if (this.refusesAll)
      throw new Error(`The disk was asked for ${path}.`);
    const link: string | undefined = [...this.links.keys()].find(t => path === t || path.startsWith(`${t}/`) || path.startsWith(`${t}\\`));
    if (this.refusesTargets && !Object.isUndefined(link))
      throw new Error(`The target of ${link} was opened.`);
  }

  private parentOf(path: string): string {
    return /^(?:[A-Za-z]:\\|\\\\)/u.test(path) ? win32.dirname(path) : dirname(path);
  }

  private nameOf(path: string): string {
    return /^(?:[A-Za-z]:\\|\\\\)/u.test(path) ? win32.basename(path) : basename(path);
  }
}
