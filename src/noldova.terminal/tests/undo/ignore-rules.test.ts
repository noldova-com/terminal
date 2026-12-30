/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, it } from "vitest";

import { IgnorePattern } from "../../src/undo/models/ignore-pattern.ts";
import { IgnoreRules } from "../../src/undo/services/ignore-rules.ts";

class Repository {
  private static readonly roots: string[] = [];
  public readonly root: string;

  private constructor(root: string) {
    this.root = root;
  }

  public static async createAsync(files: Readonly<Record<string, string>>): Promise<Repository> {
    const root: string = await mkdtemp(path.join(tmpdir(), "terminal-ignore-"));
    Repository.roots.push(root);
    for (const [name, content] of Object.entries(files)) {
      const file: string = path.join(root, ...name.split("/"));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    return new Repository(root);
  }

  public static async removeAllAsync(): Promise<void> {
    for (const root of Repository.roots.splice(0))
      await rm(root, { recursive: true, force: true });
  }

  public pathOf(name: string): string {
    return path.join(this.root, ...name.split("/"));
  }

  public async rulesAsync(folder: string, read: readonly string[]): Promise<IgnoreRules> {
    const rules: IgnoreRules = await IgnoreRules.loadAsync(this.pathOf(folder));
    for (const relativeFolder of read)
      await rules.readFolderAsync(relativeFolder);
    return rules;
  }
}

class PatternCase {
  public readonly line: string;
  public readonly path: string;
  public readonly isFolder: boolean;

  public constructor(line: string, path: string, isFolder: boolean) {
    this.line = line;
    this.path = path;
    this.isFolder = isFolder;
  }

  public matches(): boolean | null {
    return IgnorePattern.parse(this.line)?.matches(this.path, this.isFolder) ?? null;
  }
}

afterEach(async () => {
  await Repository.removeAllAsync();
});

describe("IgnorePattern", () => {
  it("matches a .gitignore line as git does: by name at any depth, anchored by a slash, folders only by a trailing one, and with *, ?, [] and **", () => {
    const cases: readonly PatternCase[] = [
      new PatternCase("*.log", "a.log", false), new PatternCase("*.log", "src/deep/a.log", false), new PatternCase("*.log", "a.logs", false),
      new PatternCase("/out", "out", true), new PatternCase("/out", "src/out", true), new PatternCase("docs/*.md", "docs/a.md", false),
      new PatternCase("docs/*.md", "docs/sub/a.md", false), new PatternCase("build/", "build", true), new PatternCase("build/", "build", false),
      new PatternCase("a?.txt", "ab.txt", false), new PatternCase("a?.txt", "a/.txt", false), new PatternCase("[ab].txt", "b.txt", false),
      new PatternCase("[!ab].txt", "b.txt", false), new PatternCase("**/cache", "x/y/cache", true), new PatternCase("logs/**", "logs/a/b.txt", false),
      new PatternCase("a/**/b", "a/b", false), new PatternCase("a/**/b", "a/x/y/b", false), new PatternCase("a.c+(d)", "a.c+(d)", false), new PatternCase("a[b", "a[b", false), new PatternCase("a[b", "ab", false),
      new PatternCase("trail \\ ", "trail  ", false)
    ];

    assert.deepEqual(cases.map(t => t.matches()), [
      true, true, false, true, false, true, false, true, false, true, false, true, false, true, true, true, true, true, true, false, true
    ]);
  });

  it("reads nothing from a blank line, a comment, or a lone slash, and takes a negation and escaped # and ! as git does", () => {
    const lines: readonly (IgnorePattern | null)[] = ["", "   ", "# a comment", "/", "!/"].map(t => IgnorePattern.parse(t));
    const negated: IgnorePattern | null = IgnorePattern.parse("!keep.log");
    const hash: IgnorePattern | null = IgnorePattern.parse("\\#name");
    const bang: IgnorePattern | null = IgnorePattern.parse("\\!name");

    assert.deepEqual(lines, [null, null, null, null, null]);
    assert.deepEqual([negated?.isNegated, negated?.matches("keep.log", false), hash?.matches("#name", false), bang?.isNegated, bang?.matches("!name", false)],
      [true, true, true, false, true]);
  });
});

describe("IgnoreRules", () => {
  it("skips what the folder's .gitignore files and the repository's above it ignore, with deeper files and later lines winning, and always .git and node_modules", async () => {
    const repository: Repository = await Repository.createAsync({
      ".git/HEAD": "ref", ".gitignore": "*.log\n/app/out/\n", "app/.gitignore": "dist/\n!keep.log\n", "app/src/.gitignore": "keep.log\n"
    });

    const rules: IgnoreRules = await repository.rulesAsync("app", ["", "src"]);

    assert.deepEqual([
      rules.isIgnored("a.log", false), rules.isIgnored("keep.log", false), rules.isIgnored("src/keep.log", false), rules.isIgnored("out", true),
      rules.isIgnored("out/x.txt", false), rules.isIgnored("dist/x.js", false), rules.isIgnored("src/dist", true), rules.isIgnored("build/icon.png", false),
      rules.isIgnored("node_modules/x/index.js", false), rules.isIgnored(".git", true), rules.isIgnored("src/a.ts", false)
    ], [true, false, true, true, true, true, true, false, true, true, false]);
  });

  it("reads no .gitignore above a folder outside a repository, nor one too large or that isn't a file, and knows a .gitignore path", async () => {
    const repository: Repository = await Repository.createAsync({ ".gitignore": "*.txt\n", "work/.gitignore/x": "", "big/.gitignore": `${"x".repeat(1024 * 1024)}\n` });

    const work: IgnoreRules = await repository.rulesAsync("work", [""]);
    const big: IgnoreRules = await repository.rulesAsync("big", [""]);

    assert.deepEqual([work.isIgnored("a.txt", false), big.isIgnored("x", false), IgnoreRules.isRulesFile(".gitignore"), IgnoreRules.isRulesFile("a/.gitignore"),
      IgnoreRules.isRulesFile("a.gitignore")], [false, false, true, true, false]);
  });
});
