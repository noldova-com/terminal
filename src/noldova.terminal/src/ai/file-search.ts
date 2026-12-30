/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { Dirent, Stats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import type { CommandWord } from "./command-line.ts";

export type FoundFile = { readonly path: string; readonly isFolder: boolean };

/** What a wildcard or a search takes. It is cut when there was too much to look at. */
export type Found = { readonly files: readonly FoundFile[]; readonly isCut: boolean };

type Entry = FoundFile & { readonly name: string; readonly depth: number; readonly isLink: boolean; stats: Stats | null };
type Test = (entry: Entry) => boolean | Promise<boolean>;

/** Finds the files a command would take by reading folders, as the shell's wildcards and "find" do. It gives null for a form it doesn't know, and never guesses. */
export class FileSearch {
  private static readonly maximumEntries: number = 20_000;
  private static readonly maximumMilliseconds: number = 800;
  private static readonly dayMilliseconds: number = 86_400_000;
  private readonly folder: string;
  private readonly until: number = Date.now() + FileSearch.maximumMilliseconds;
  private left: number = FileSearch.maximumEntries;
  private isCut: boolean = false;

  private constructor(folder: string) {
    this.folder = folder;
  }

  /** The files these words name; null when one holds a variable, or takes in the whole home folder. */
  public static async ofWordsAsync(words: readonly CommandWord[], folder: string): Promise<Found | null> {
    const search: FileSearch = new FileSearch(folder), files: Map<string, FoundFile> = new Map();
    for (const word of words) {
      if (!word.isPlain)
        return null;
      for (const pattern of FileSearch.openBraces(word.pattern)) {
        const found: readonly FoundFile[] | null = await search.expandAsync(pattern);
        if (found === null)
          return null;
        for (const file of found)
          files.set(file.path, file);
      }
    }
    return { files: [...files.values()], isCut: search.isCut };
  }

  /** The files a "find" gives to its action, by its own rules, also where these differ from what was meant. */
  public static async ofFindAsync(words: readonly CommandWord[], folder: string): Promise<Found | null> {
    if (words.some(t => !t.isPlain && t.text !== "{}"))
      return null;
    const texts: string[] = words.slice(1).map(t => t.text);
    const first: number = texts.findIndex(t => /^[-(!]/.test(t));
    const roots: readonly string[] = first < 0 ? texts : texts.slice(0, first), rest: string[] = first < 0 ? [] : texts.slice(first);
    const depthOf = (name: string, usual: number): number => {
      const at: number = rest.indexOf(name);
      return at < 0 ? usual : Number(rest.splice(at, 2)[1]);
    };
    const maximum: number = depthOf("-maxdepth", Infinity), minimum: number = depthOf("-mindepth", 0);
    const taken: FoundFile[] = [], pruned: Set<string> = new Set();
    const search: FileSearch = new FileSearch(folder);
    const test: Test | null = search.readTests(rest, t => taken.push({ path: t.path, isFolder: t.isFolder }), t => pruned.add(t.path));
    if (test === null || roots.length === 0)
      return null;
    for (const root of roots) {
      const start: string = search.resolve(root);
      if (maximum > 1 && FileSearch.isAboveHome(start))
        return null;
      const stats: Stats | null = await lstat(start).catch(() => null);
      if (stats === null)
        continue;
      const visitAsync = async (entry: Entry): Promise<void> => {
        if (entry.depth >= minimum && entry.depth > 0)
          await test(entry);
        if (!entry.isFolder || entry.depth >= maximum || pruned.has(entry.path))
          return;
        for (const child of await search.listAsync(entry.path))
          await visitAsync({ path: path.join(entry.path, child.name), name: child.name, isFolder: child.isDirectory(), isLink: child.isSymbolicLink(), depth: entry.depth + 1, stats: null });
      };
      await visitAsync({ path: start, name: root, isFolder: stats.isDirectory(), isLink: false, depth: 0, stats });
    }
    return { files: taken, isCut: search.isCut };
  }

  private resolve(text: string): string {
    return path.resolve(this.folder, text.replace(/^~(?=\/|$)/, homedir()));
  }

  /** The whole home folder is never searched: that takes long, and macOS would ask for permissions. */
  private static isAboveHome(folder: string): boolean {
    return `${homedir()}/`.startsWith(folder === "/" ? "/" : `${folder}/`);
  }

  private async listAsync(folder: string): Promise<readonly Dirent[]> {
    if (this.left <= 0 || Date.now() > this.until) {
      this.isCut = true;
      return [];
    }
    const entries: readonly Dirent[] = await readdir(folder, { withFileTypes: true }).catch(() => []);
    this.left -= entries.length;
    return entries;
  }

  private static openBraces(pattern: string): readonly string[] {
    const found: RegExpExecArray | null = /(?<!\\)\{([^{}\\]*,[^{}\\]*)\}/.exec(pattern);
    return found === null ? [pattern] : (found[1] ?? "").split(",").flatMap(t => FileSearch.openBraces(pattern.slice(0, found.index) + t + pattern.slice(found.index + found[0].length)));
  }

  private async expandAsync(pattern: string): Promise<readonly FoundFile[] | null> {
    // zsh's own signs behind a wildcard, such as *(.) or *(om[1]), and the ones of a bash option.
    if (/(?<!\\)[()|^#]/.test(pattern))
      return null;
    const isFolderOnly: boolean = pattern.endsWith("/"), parts: readonly string[] = pattern.split("/").filter(t => t !== "" && t !== ".");
    let places: FoundFile[] = [{ path: pattern.startsWith("/") ? "/" : this.folder, isFolder: true }];
    if (parts[0] === "~")
      places = [{ path: homedir(), isFolder: true }];
    for (const part of parts[0] === "~" ? parts.slice(1) : parts) {
      const next: FoundFile[] = [];
      for (const place of places.filter(t => t.isFolder)) {
        if (part === "**") {
          if (FileSearch.isAboveHome(place.path))
            return null;
          next.push(...await this.foldersAsync(place));
        }
        else if (/(?<!\\)[*?[]/.test(part)) {
          const shape: RegExp = FileSearch.toShape(part, false);
          for (const entry of await this.listAsync(place.path))
            if (shape.test(entry.name) && (!entry.name.startsWith(".") || part.startsWith(".")))
              next.push({ path: path.join(place.path, entry.name), isFolder: entry.isDirectory() });
        }
        else {
          const named: string = path.join(place.path, part.replace(/\\(.)/g, "$1")), stats: Stats | null = await lstat(named).catch(() => null);
          if (stats !== null)
            next.push({ path: named, isFolder: stats.isDirectory() });
        }
      }
      places = next;
    }
    return isFolderOnly ? places.filter(t => t.isFolder) : places;
  }

  private async foldersAsync(place: FoundFile): Promise<readonly FoundFile[]> {
    const folders: FoundFile[] = [place];
    for (const entry of await this.listAsync(place.path))
      if (entry.isDirectory() && !entry.name.startsWith("."))
        folders.push(...await this.foldersAsync({ path: path.join(place.path, entry.name), isFolder: true }));
    return folders;
  }

  private static toShape(pattern: string, isCaseless: boolean): RegExp {
    let source: string = "";
    for (let index: number = 0; index < pattern.length; index++) {
      const character: string = pattern[index] ?? "", end: number = character === "[" ? pattern.indexOf("]", index + 2) : -1;
      if (character === "\\")
        source += FileSearch.escape(pattern[++index] ?? "");
      else if (character === "*" || character === "?")
        source += character === "*" ? "[^]*" : "[^]";
      else if (end > 0) {
        source += `[${pattern.slice(index + 1, end).replace(/^!/, "^").replace(/\\|\[(?!:)/g, "\\$&").replace(/\[:(\w+):\]/g, (_, name: string) => ({ digit: "0-9", alpha: "a-zA-Z", upper: "A-Z", lower: "a-z", alnum: "a-zA-Z0-9", space: "\\s" })[name] ?? "")}]`;
        index = end;
      }
      else
        source += FileSearch.escape(character);
    }
    return new RegExp(`^${source}$`, isCaseless ? "i" : "");
  }

  private static escape(character: string): string {
    return character.replace(/[\\^$.*+?()[\]{}|/]/, "\\$&");
  }

  /** Reads find's conditions. Without an action each file that fits is taken; an action takes it where it stands. */
  private readTests(texts: readonly string[], take: (entry: Entry) => void, prune: (entry: Entry) => void): Test | null {
    let at: number = 0, hasAction: boolean = false;
    const act: Test = t => {
      take(t);
      return true;
    };
    const readOr = (): Test => {
      const tests: Test[] = [readAnd()];
      while (texts[at] === "-o" || texts[at] === "-or") {
        at++;
        tests.push(readAnd());
      }
      return async t => {
        for (const test of tests)
          if (await test(t))
            return true;
        return false;
      };
    };
    const readAnd = (): Test => {
      const tests: Test[] = [];
      while (at < texts.length && texts[at] !== "-o" && texts[at] !== "-or" && texts[at] !== ")")
        if (texts[at] === "-a" || texts[at] === "-and")
          at++;
        else
          tests.push(readOne());
      return async t => {
        for (const test of tests)
          if (!await test(t))
            return false;
        return true;
      };
    };
    const readOne = (): Test => {
      const name: string = texts[at++] ?? "";
      if (name === "!" || name === "-not") {
        const test: Test = readOne();
        return async t => !await test(t);
      }
      if (name === "(") {
        const test: Test = readOr();
        if (texts[at++] !== ")")
          throw new Error("The bracket isn't closed.");
        return test;
      }
      if (["-print", "-print0", "-delete"].includes(name)) {
        hasAction = true;
        return act;
      }
      if (/^-(?:exec|ok)(?:dir)?$/.test(name)) {
        while (at < texts.length && texts[at] !== ";" && texts[at] !== "+")
          at++;
        at++;
        hasAction = true;
        return act;
      }
      if (name === "-prune")
        return t => {
          prune(t);
          return true;
        };
      if (name === "-depth")
        return () => true;
      if (name === "-empty")
        return async t => t.isFolder ? (await readdir(t.path).catch(() => ["?"])).length === 0 : (await FileSearch.statAsync(t))?.size === 0;
      return this.readTest(name, texts[at++] ?? "");
    };
    try {
      const test: Test = readOr();
      if (at < texts.length)
        return null;
      return hasAction ? test : async t => await test(t) && act(t);
    }
    catch {
      return null;
    }
  }

  private readTest(name: string, value: string): Test {
    if (/^-i?name$/.test(name)) {
      const shape: RegExp = FileSearch.toShape(value, name === "-iname");
      return t => shape.test(t.name);
    }
    if (/^-i?path$/.test(name)) {
      const shape: RegExp = FileSearch.toShape(value, name === "-ipath"), isBare: boolean = !/^(?:[./~])/.test(value) && !value.startsWith("*");
      // What find calls a file starts with the folder as it was written, which is nearly always ".".
      return t => shape.test(value.startsWith("/") ? t.path : isBare ? path.relative(this.folder, t.path) : `./${path.relative(this.folder, t.path)}`);
    }
    if (name === "-type" && /^[fdl]$/.test(value))
      return t => value === "l" ? t.isLink : value === "d" ? t.isFolder : !t.isFolder && !t.isLink;
    const [, sign = "", number = "", unit = ""] = /^([+-]?)(\d+)([a-zA-Z]?)$/.exec(value) ?? [];
    const compare = (t: number): boolean => sign === "+" ? t > Number(number) : sign === "-" ? t < Number(number) : t === Number(number);
    const size: number | undefined = { "": 512, c: 1, k: 1024, M: 1024 ** 2, G: 1024 ** 3 }[unit];
    if (name === "-size" && number !== "" && size !== undefined)
      return async t => compare(Math.ceil(((await FileSearch.statAsync(t))?.size ?? 0) / size));
    const age: number | undefined = name === "-mtime" ? { "": 1, d: 1, h: 1 / 24, w: 7 }[unit] : name === "-mmin" && unit === "" ? 1 / 1440 : undefined;
    if (number !== "" && age !== undefined) {
      // Whole days are rounded down, whatever the manual says; minutes and other units aren't.
      const isExact: boolean = unit !== "" || name === "-mmin";
      if (isExact && sign === "")
        throw new Error("An exact age fits nearly nothing.");
      return async t => {
        const units: number = (Date.now() - ((await FileSearch.statAsync(t))?.mtimeMs ?? 0)) / (FileSearch.dayMilliseconds * age);
        return compare(isExact ? units : Math.floor(units));
      };
    }
    throw new Error("The condition isn't known.");
  }

  private static async statAsync(entry: Entry): Promise<Stats | null> {
    entry.stats ??= await lstat(entry.path).catch(() => null);
    return entry.stats;
  }
}
