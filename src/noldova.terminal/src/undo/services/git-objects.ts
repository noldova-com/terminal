/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { link, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * A Git folder of undo's own that holds no content itself: it has second names for the packs and objects of the person's repositories, so what is found here
 * stays when a command cleans the repository up or deletes it. On another disk, and on Windows, it only points to them. Git runs here alone, never in the
 * person's repository, so nothing set there, such as a hook or a filter, is ever used.
 */
export class GitObjects {
  private static readonly idleMilliseconds: number = 5_000;
  private static readonly maximumDepth: number = 5;
  private static readonly packFile: RegExp = /^pack-[0-9a-f]+\.(pack|idx)$/u;
  private static readonly newHashes: RegExp = /objectformat\s*=\s*sha256/iu;
  private static readonly blobLine: RegExp = /^[0-9a-f]+ blob (\d+)$/u;
  private static readonly lineFeed: number = 10;
  private static readonly folderMode: number = 0o700;
  /** An empty file in place of the person's settings. Git on Windows doesn't take the null device for it. */
  private static readonly noSettings: string = "no-settings";

  private readonly folder: string;
  private readonly program: string;
  private readonly keepsNames: boolean;
  private readonly stores: Set<string> = new Set<string>();
  private reader: ChildProcessWithoutNullStreams | null = null;
  private idle: NodeJS.Timeout | null = null;
  private readonly running: Set<Promise<void>> = new Set<Promise<void>>();
  private answer: ((content: Buffer | null) => void) | null = null;
  private chunks: Buffer[] = [];
  private received: number = 0;
  private awaited: number | null = null;

  public constructor(folder: string, program: string, platform: NodeJS.Platform) {
    this.folder = folder;
    this.program = program;
    this.keepsNames = platform !== "win32";
  }

  /** Where the repository keeps its objects, given its `.git`: a folder, or a file that names one. Null when there is none to read. */
  public static async storeOfAsync(marker: string): Promise<string | null> {
    try {
      let folder: string = marker;
      if ((await lstat(marker)).isFile()) {
        const named: string | undefined = /^gitdir: (.+)$/mu.exec(await readFile(marker, "utf8"))?.[1];
        if (Object.isUndefined(named))
          return null;
        folder = path.resolve(path.dirname(marker), named.trim());
      }
      const shared: string | null = await readFile(path.join(folder, "commondir"), "utf8").then(t => t.trim(), () => null);
      if (!Object.isNull(shared))
        folder = path.resolve(folder, shared);
      if (GitObjects.newHashes.test(await readFile(path.join(folder, "config"), "utf8")))
        return null;
      const store: string = path.join(folder, "objects");
      return (await lstat(store)).isDirectory() ? store : null;
    }
    catch {
      return null;
    }
  }

  /** Makes the folder anew over the given stores and those they point to. */
  public async openAsync(stores: Iterable<string>): Promise<void> {
    await this.closeAsync();
    for (const store of stores)
      await this.addAsync(store, 0);
    await mkdir(path.join(this.folder, "objects", "pack"), { recursive: true, mode: GitObjects.folderMode });
    await mkdir(path.join(this.folder, "objects", "info"));
    await mkdir(path.join(this.folder, "refs"));
    await writeFile(path.join(this.folder, GitObjects.noSettings), String.empty);
    await writeFile(path.join(this.folder, "HEAD"), "ref: refs/heads/none\n");
    await writeFile(path.join(this.folder, "config"), "[core]\n\trepositoryformatversion = 0\n\tbare = true\n");
    await writeFile(path.join(this.folder, "objects", "info", "alternates"), [...this.stores].map(t => `${t}\n`).join(String.empty));
    if (this.keepsNames)
      for (const store of this.stores)
        for (const name of (await readdir(path.join(store, "pack")).catch((): string[] => [])).filter(t => GitObjects.packFile.test(t)))
          await link(path.join(store, "pack", name), path.join(this.folder, "objects", "pack", name)).catch(() => undefined);
  }

  /** Which of the objects are there. */
  public async findAsync(objectIds: readonly string[]): Promise<ReadonlySet<string>> {
    const output: string = await new Promise<string>((resolve, reject) => {
      const git: ChildProcessWithoutNullStreams = this.start("--batch-check");
      const chunks: Buffer[] = [];
      git.on("error", reject);
      git.stdin.on("error", () => undefined);
      git.stderr.resume();
      git.stdout.on("data", (t: Buffer) => chunks.push(t));
      git.on("close", () => resolve(Buffer.concat(chunks).toString("latin1")));
      git.stdin.end(objectIds.map(t => `${t}\n`).join(String.empty));
    });
    const found: Set<string> = new Set<string>(output.split("\n").filter(t => GitObjects.blobLine.test(t)).map(t => t.slice(0, t.indexOf(" "))));
    if (this.keepsNames)
      for (const objectId of found)
        await this.nameAsync(objectId);
    return found;
  }

  /** What the object holds, or null when it's gone. One at a time. */
  public readAsync(objectId: string): Promise<Buffer | null> {
    if (!Object.isNull(this.idle))
      clearTimeout(this.idle);
    return new Promise<Buffer | null>(resolve => {
      this.answer = resolve;
      this.reader ??= this.startReader();
      this.reader.stdin.write(`${objectId}\n`);
    });
  }

  public async closeAsync(): Promise<void> {
    this.endReader();
    this.stores.clear();
    // Windows removes no folder that a program still runs in.
    await Promise.all(this.running);
    await rm(this.folder, { recursive: true, force: true, maxRetries: 5 });
  }

  private async addAsync(store: string, depth: number): Promise<void> {
    if (this.stores.has(store) || depth > GitObjects.maximumDepth || /["\n]|^#/u.test(store))
      return;
    this.stores.add(store);
    const others: string = await readFile(path.join(store, "info", "alternates"), "utf8").catch(() => String.empty);
    for (const other of others.split("\n").filter(t => t !== String.empty && !t.startsWith("#")))
      await this.addAsync(path.resolve(store, other), depth + 1);
  }

  /** An object outside a pack has a file of its own, which needs a second name too. */
  private async nameAsync(objectId: string): Promise<void> {
    const folder: string = objectId.slice(0, 2);
    const name: string = objectId.slice(2);
    for (const store of this.stores) {
      const file: string = path.join(store, folder, name);
      if (!await lstat(file).then(() => true, () => false))
        continue;
      await mkdir(path.join(this.folder, "objects", folder), { recursive: true });
      await link(file, path.join(this.folder, "objects", folder, name)).catch(() => undefined);
      return;
    }
  }

  private start(mode: string): ChildProcessWithoutNullStreams {
    const system: string | undefined = process.env["SystemRoot"];
    const git: ChildProcessWithoutNullStreams = spawn(this.program, ["cat-file", mode], {
      cwd: this.folder, windowsHide: true,
      env: { GIT_DIR: this.folder, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(this.folder, GitObjects.noSettings), GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", LC_ALL: "C",
        ...Object.isUndefined(system) ? {} : { SystemRoot: system } }
    });
    const ended: Promise<void> = new Promise<void>(resolve => {
      git.once("close", () => resolve());
      git.once("error", () => resolve());
    });
    this.running.add(ended);
    void ended.then(() => this.running.delete(ended));
    return git;
  }

  private startReader(): ChildProcessWithoutNullStreams {
    const git: ChildProcessWithoutNullStreams = this.start("--batch");
    const end: () => void = () => {
      if (this.reader !== git)
        return;
      this.reader = null;
      this.finish(null);
    };
    git.on("error", end);
    git.on("close", end);
    git.stdin.on("error", () => undefined);
    git.stderr.resume();
    git.stdout.on("data", (t: Buffer) => {
      if (this.reader === git)
        this.receive(t);
    });
    return git;
  }

  private receive(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.received += chunk.length;
    if (Object.isNull(this.awaited)) {
      const text: Buffer = Buffer.concat(this.chunks);
      const end: number = text.indexOf(GitObjects.lineFeed);
      if (end < 0)
        return;
      const size: string | undefined = GitObjects.blobLine.exec(text.subarray(0, end).toString("latin1"))?.[1];
      if (Object.isUndefined(size)) {
        this.finish(null);
        return;
      }
      this.chunks = [text.subarray(end + 1)];
      this.received = text.length - end - 1;
      this.awaited = Number(size);
    }
    if (this.received > this.awaited)
      this.finish(Buffer.concat(this.chunks).subarray(0, this.awaited));
  }

  private finish(content: Buffer | null): void {
    this.chunks = [];
    this.received = 0;
    this.awaited = null;
    const { answer } = this;
    this.answer = null;
    this.idle = setTimeout(() => this.endReader(), GitObjects.idleMilliseconds);
    this.idle.unref();
    answer?.(content);
  }

  private endReader(): void {
    if (!Object.isNull(this.idle))
      clearTimeout(this.idle);
    this.idle = null;
    const { reader } = this;
    this.reader = null;
    reader?.stdin.end();
    const { answer } = this;
    this.answer = null;
    this.chunks = [];
    this.received = 0;
    this.awaited = null;
    answer?.(null);
  }
}
