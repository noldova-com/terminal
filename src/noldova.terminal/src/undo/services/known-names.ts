/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

/**
 * Which names a look at a folder proves to be there or missing. A name is missing only when its folder was read whole and without an error, and didn't hold it.
 * Anything else was there, or may have been, so nothing found at it later counts as made by a command.
 */
export class KnownNames {
  private static readonly separator: string = "/";

  /** The folders whose names were all read, with the id each had then. */
  private readonly read: Map<string, bigint> = new Map<string, bigint>();
  /** What was there, or may have been, with nothing else known of it: a folder that couldn't be read, a file left out, a file whose content before isn't known. */
  private readonly unknown: Set<string> = new Set<string>();

  public addRead(folder: string, id: bigint): void {
    this.read.set(folder, id);
  }

  public get readFolders(): readonly string[] {
    return [...this.read.keys()];
  }

  public addUnknown(relativePath: string): void {
    this.unknown.add(relativePath);
  }

  public isRead(folder: string, id: bigint): boolean {
    return this.read.get(folder) === id;
  }

  /** Whether the path lies in something unknown. The path itself doesn't count. */
  public isInUnknown(relativePath: string): boolean {
    return this.unknown.has("") || KnownNames.isUnder(relativePath, this.unknown);
  }

  /** Whether the path was missing, as far as nobody keeps a file for it. */
  public wasMissing(relativePath: string): boolean {
    const top: string = this.topUnread(relativePath);
    return this.read.has(KnownNames.parentOf(top)) && !this.read.has(top) && !this.unknown.has(top);
  }

  /** The nearest path at or above this one whose folder was read, or the first part of the path when none was. */
  public topUnread(relativePath: string): string {
    let top: string = relativePath;
    while (!this.read.has(KnownNames.parentOf(top)) && KnownNames.parentOf(top) !== "")
      top = KnownNames.parentOf(top);
    return top;
  }

  /**
   * Finds the paths that are another spelling of a name that was there, as after `mv Read.txt read.txt`. Many disks take both for the same file, so they are
   * unknown. `kept` are the files known to be there, none of them among the paths.
   */
  public addSpellings(relativePaths: Iterable<string>, kept: readonly Iterable<string>[]): void {
    const tops: Map<string, Set<string>> = new Map<string, Set<string>>();
    for (const relativePath of relativePaths) {
      const top: string = this.topUnread(relativePath);
      if (!this.wasMissing(top))
        continue;
      const plain: string = KnownNames.plainOf(top);
      tops.set(plain, (tops.get(plain) ?? new Set<string>()).add(top));
    }
    if (tops.size === 0)
      return;
    const found: string[] = [];
    for (const names of [...kept, this.read.keys(), this.unknown])
      for (const name of names)
        found.push(...[...tops.get(KnownNames.plainOf(name)) ?? []].filter(t => t !== name));
    for (const name of found)
      this.unknown.add(name);
  }

  /** Takes over a newer look, which says all there is to say about the paths looked at and what lies under them. */
  public renew(looked: ReadonlySet<string>, now: KnownNames): void {
    const old: ReadonlySet<string> = new Set<string>([...looked].filter(t => this.read.has(t) || this.unknown.has(t)));
    if (old.size > 0)
      for (const names of [this.read, this.unknown])
        for (const name of names.keys())
          if (old.has(name) || KnownNames.isUnder(name, old))
            names.delete(name);
    for (const [folder, id] of now.read)
      this.read.set(folder, id);
    for (const name of now.unknown) {
      this.read.delete(name);
      this.unknown.add(name);
    }
  }

  public static isUnder(relativePath: string, folders: ReadonlySet<string>): boolean {
    for (let end = relativePath.indexOf(KnownNames.separator); end >= 0; end = relativePath.indexOf(KnownNames.separator, end + 1))
      if (folders.has(relativePath.slice(0, end)))
        return true;
    return false;
  }

  private static plainOf(relativePath: string): string {
    return relativePath.normalize("NFC").toUpperCase().normalize("NFC");
  }

  public static parentOf(relativePath: string): string {
    return relativePath.slice(0, Math.max(0, relativePath.lastIndexOf(KnownNames.separator)));
  }
}
