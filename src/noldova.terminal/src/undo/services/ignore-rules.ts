/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { BigIntStats } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";

import { IgnorePattern } from "../models/ignore-pattern.ts";
import { IgnoreFile } from "../models/ignore-file.ts";

export class IgnoreRules {
  public static readonly fileName: string = ".gitignore";
  public static readonly alwaysSkipped: ReadonlySet<string> = new Set<string>([".git", "node_modules"]);
  private static readonly repositoryMarker: string = ".git";
  private static readonly separator: string = "/";
  private static readonly lineBreak: RegExp = /\r?\n/u;
  private static readonly maximumFileBytes: bigint = 1024n * 1024n;

  private readonly folder: string;
  /** False leaves out only what is always left out. */
  public readonly followsFiles: boolean;
  private readonly outer: readonly IgnoreFile[];
  private readonly inner: Map<string, IgnoreFile> = new Map<string, IgnoreFile>();

  private constructor(folder: string, outer: readonly IgnoreFile[], followsFiles: boolean = true) {
    this.followsFiles = followsFiles;
    this.folder = folder;
    this.outer = outer;
  }

  public static none(folder: string): IgnoreRules {
    return new IgnoreRules(folder, []);
  }

  public static async loadAsync(folder: string, followsFiles: boolean = true): Promise<IgnoreRules> {
    if (!followsFiles)
      return new IgnoreRules(folder, [], false);
    const outer: IgnoreFile[] = [];
    let prefix: string = "";
    let current: string = folder;
    while (!await IgnoreRules.existsAsync(path.join(current, IgnoreRules.repositoryMarker))) {
      const parent: string = path.dirname(current);
      if (parent === current)
        return new IgnoreRules(folder, []);
      prefix = `${path.basename(current)}${IgnoreRules.separator}${prefix}`;
      current = parent;
      const patterns: readonly IgnorePattern[] = await IgnoreRules.readPatternsAsync(current);
      if (patterns.length > 0)
        outer.unshift(new IgnoreFile(prefix, patterns));
    }
    return new IgnoreRules(folder, outer);
  }

  public static async leavesOutAsync(folder: string): Promise<boolean> {
    return (await IgnoreRules.loadAsync(folder)).isFolderIgnored();
  }

  public static isRulesFile(relativePath: string): boolean {
    return relativePath === IgnoreRules.fileName || relativePath.endsWith(`${IgnoreRules.separator}${IgnoreRules.fileName}`);
  }

  public async readFolderAsync(relativeFolder: string): Promise<void> {
    if (!this.followsFiles)
      return;
    const patterns: readonly IgnorePattern[] = await IgnoreRules.readPatternsAsync(path.join(this.folder, ...relativeFolder.split(IgnoreRules.separator)));
    if (patterns.length > 0)
      this.inner.set(relativeFolder, new IgnoreFile(relativeFolder === "" ? "" : `${relativeFolder}${IgnoreRules.separator}`, patterns));
  }

  public isIgnored(relativePath: string, isFolder: boolean): boolean {
    const parts: readonly string[] = relativePath.split(IgnoreRules.separator);
    for (let length = 1; length < parts.length; length++)
      if (this.matches(parts.slice(0, length).join(IgnoreRules.separator), true))
        return true;
    return this.matches(relativePath, isFolder);
  }

  public matches(relativePath: string, isFolder: boolean): boolean {
    const parts: readonly string[] = relativePath.split(IgnoreRules.separator);
    if (parts.some(t => IgnoreRules.alwaysSkipped.has(t)))
      return true;
    let isIgnored: boolean = false;
    for (const file of this.outer)
      isIgnored = file.decide(`${file.prefix}${relativePath}`, isFolder, isIgnored);
    for (let length = 0; length < parts.length; length++) {
      const file: IgnoreFile | undefined = this.inner.get(parts.slice(0, length).join(IgnoreRules.separator));
      if (!Object.isUndefined(file))
        isIgnored = file.decide(relativePath.slice(file.prefix.length), isFolder, isIgnored);
    }
    return isIgnored;
  }

  private isFolderIgnored(): boolean {
    const top: string = this.outer.reduce((longest, t) => t.prefix.length > longest.length ? t.prefix : longest, "");
    const base: string = this.folder.slice(0, this.folder.length + 1 - top.length);
    let current: string = base;
    for (const name of top.split(IgnoreRules.separator).filter(t => t !== "")) {
      current = `${current}${name}`;
      let isIgnored: boolean = false;
      for (const file of this.outer) {
        const start: string = this.folder.slice(0, this.folder.length + 1 - file.prefix.length);
        if (current.length > start.length)
          isIgnored = file.decide(current.slice(start.length).replaceAll(path.sep, IgnoreRules.separator), true, isIgnored);
      }
      if (isIgnored)
        return true;
      current = `${current}${path.sep}`;
    }
    return false;
  }

  private static async readPatternsAsync(folder: string): Promise<readonly IgnorePattern[]> {
    const text: string | null = await IgnoreRules.readTextAsync(path.join(folder, IgnoreRules.fileName));
    return Object.isNull(text) ? [] : text.split(IgnoreRules.lineBreak).map(t => IgnorePattern.parse(t)).filter(t => !Object.isNull(t));
  }

  private static async readTextAsync(file: string): Promise<string | null> {
    try {
      const stats: BigIntStats = await lstat(file, { bigint: true });
      return stats.isFile() && stats.size <= IgnoreRules.maximumFileBytes ? await readFile(file, "utf8") : null;
    }
    catch {
      return null;
    }
  }

  private static async existsAsync(location: string): Promise<boolean> {
    return await lstat(location).then(() => true, () => false);
  }
}
