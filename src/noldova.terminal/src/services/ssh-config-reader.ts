/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import type { IFileSystemReader } from "../interfaces/i-file-system-reader.ts";
import { SshConfig } from "../models/ssh-config.ts";
import { Resources } from "../resources.ts";

export class SshConfigReader {
  private readonly fileSystem: IFileSystemReader;
  private readonly homeFolder: string;
  private readonly folder: string;

  public constructor(fileSystem: IFileSystemReader, homeFolder: string) {
    this.fileSystem = fileSystem;
    this.homeFolder = homeFolder;
    this.folder = path.join(homeFolder, Resources.sshFolder);
  }

  public async readAsync(): Promise<SshConfig> {
    const hosts: string[] = [];
    const paths: Set<string> = new Set<string>();
    await this.readFileAsync(path.join(this.folder, Resources.sshConfigFile), 0, hosts, paths);
    return new SshConfig([...new Set(hosts)], [...paths]);
  }

  public static split(line: string): readonly string[] | null {
    const words: string[] = [];
    let word: string = "";
    let isStarted: boolean = false;
    let quote: string | null = null;
    for (let index: number = 0; index < line.length; index++) {
      const character: string = line.charAt(index);
      if (character === Resources.sshEscape && Resources.sshEscaped.includes(line.charAt(index + 1))) {
        word += line.charAt(++index);
        isStarted = true;
        continue;
      }
      if (!Object.isNull(quote)) {
        word += character === quote ? "" : character;
        quote = character === quote ? null : quote;
        continue;
      }
      if (Resources.sshQuotes.includes(character)) {
        quote = character;
        isStarted = true;
      }
      else if (Resources.sshSpace.test(character)) {
        if (isStarted)
          words.push(word);
        word = "";
        isStarted = false;
      }
      else if (character === Resources.sshComment && !isStarted)
        break;
      else {
        word += character;
        isStarted = true;
      }
    }
    if (!Object.isNull(quote))
      return null;
    return isStarted ? [...words, word] : words;
  }

  private async readFileAsync(file: string, depth: number, hosts: string[], paths: Set<string>): Promise<void> {
    paths.add(file);
    const text: string | null = await this.fileSystem.isFolderAsync(file) ? null : await this.fileSystem.readTextOrNullAsync(file);
    if (Object.isNull(text))
      return;
    for (const line of text.split(Resources.lineBreaks)) {
      const trimmed: string = line.trim();
      const keyword: string = trimmed.replace(Resources.sshAfterKeyword, "");
      const words: readonly string[] | null = SshConfigReader.split(trimmed.slice(keyword.length).replace(Resources.sshSeparator, ""));
      if (Object.isNull(words))
        continue;
      if (keyword.toLowerCase() === Resources.sshHostKeyword)
        hosts.push(...words.filter(t => SshConfigReader.isAlias(t)));
      else if (keyword.toLowerCase() === Resources.sshIncludeKeyword && depth < Resources.sshMaximumIncludeDepth) {
        for (const pattern of words) {
          for (const included of await this.expandAsync(pattern, paths))
            await this.readFileAsync(included, depth + 1, hosts, paths);
        }
      }
    }
  }

  private async expandAsync(pattern: string, paths: Set<string>): Promise<readonly string[]> {
    const full: string = path.resolve(this.folder, pattern.startsWith(Resources.sshHomePrefix) ? path.join(this.homeFolder, pattern.slice(Resources.sshHomePrefix.length)) : pattern);
    const root: string = path.parse(full).root;
    let found: readonly string[] = [root];
    for (const name of full.slice(root.length).split(path.sep)) {
      if (!Resources.sshWildcards.test(name)) {
        found = found.map(t => path.join(t, name));
        continue;
      }
      const matcher: RegExp = SshConfigReader.toMatcher(name);
      const next: string[] = [];
      for (const folder of found) {
        paths.add(folder);
        next.push(...(await this.fileSystem.readEntriesAsync(folder, true)).filter(t => matcher.test(t.name)).map(t => path.join(folder, t.name)));
      }
      found = next.sort();
    }
    return found;
  }

  private static toMatcher(name: string): RegExp {
    const body: string = [...name].map(t => Resources.sshGlobParts.get(t) ?? t.replace(Resources.sshRegExpSpecial, Resources.sshRegExpEscaped)).join("");
    return new RegExp(`^${name.startsWith(Resources.sshHiddenStart) ? "" : Resources.sshNotHidden}${body}$`, Resources.sshMatcherFlags);
  }

  private static isAlias(pattern: string): boolean {
    return pattern.length > 0 && pattern.length <= Resources.sshMaximumAliasLength && !Resources.sshWildcards.test(pattern)
      && !Resources.sshRefusedStarts.some(t => pattern.startsWith(t));
  }
}
