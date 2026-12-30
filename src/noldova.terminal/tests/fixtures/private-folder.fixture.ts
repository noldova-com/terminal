/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { CommandRunner } from "../../src/services/command-runner.ts";
import { FolderAccess } from "../../src/services/folder-access.ts";
import { PrivateFolder as AppFolder } from "../../src/services/private-folder.ts";
import { RuntimePartContexts } from "./runtime-part-contexts.fixture.ts";

export class PrivateFolder {
  private static readonly waitMilliseconds: number = 20_000;
  private static readonly windowsReaders: readonly string[] = ["S-1-3-4", "S-1-5-18", "S-1-5-32-544"];
  private static readonly administratorsSid: string = "S-1-5-32-544";
  private static readonly ownerColumnWidth: number = 23;
  private static readonly sddlSids: ReadonlyMap<string, string> = new Map<string, string>([["SY", "S-1-5-18"], ["BA", "S-1-5-32-544"], ["OW", "S-1-3-4"],
    ["BU", "S-1-5-32-545"], ["WD", "S-1-1-0"], ["AU", "S-1-5-11"], ["CO", "S-1-3-0"], ["IU", "S-1-5-4"], ["LS", "S-1-5-19"], ["NS", "S-1-5-20"]]);
  private static readonly sddlEntry: RegExp = /\(([^)]*)\)/gu;
  private static readonly macEntry: RegExp = /^\s*\d+: /mu;
  public static readonly linuxAclMissing: string | null = process.platform === "linux" && !(PrivateFolder.has("setfacl") && PrivateFolder.has("getfacl"))
    ? "setfacl and getfacl are not installed."
    : null;

  /** Makes a folder private as the app does. */
  public static async makeAsync(folder: string): Promise<void> {
    const contexts: RuntimePartContexts = new RuntimePartContexts();
    try {
      const runner: CommandRunner = new CommandRunner(contexts.create());
      await AppFolder.prepareAsync(folder, FolderAccess.create(process.platform, runner, process.env), runner, process.platform, () => undefined);
    }
    finally {
      await contexts.endAsync();
    }
  }

  public static passOnRead(folder: string): void {
    if (process.platform === "win32")
      PrivateFolder.run(join(process.env["SystemRoot"] ?? String.empty, "System32", "icacls.exe"), [folder, "/grant", "*S-1-5-32-545:(OI)(CI)R"]);
    else if (process.platform === "darwin")
      PrivateFolder.run("/bin/chmod", ["+a", "everyone allow read,list,search,file_inherit,directory_inherit", folder]);
  }

  public static passOnLinuxDefaultAcl(folder: string): void {
    PrivateFolder.run("setfacl", ["-d", "-m", "u:nobody:rx,o::rx", folder]);
  }

  public static assertPrivate(...paths: readonly string[]): void {
    if (process.platform === "win32") {
      PrivateFolder.assertWindowsReaders(paths);
      return;
    }
    for (const path of paths) {
      assert.equal(statSync(path).mode & 0o077, 0, `Others can read ${path} by its mode.`);
      if (process.platform === "darwin") {
        const listing: string = PrivateFolder.run("/bin/ls", ["-lde", path]);
        assert.doesNotMatch(listing, PrivateFolder.macEntry, `${path} has an ACL: ${listing}`);
      }
    }
  }

  public static assertLinuxEntriesMasked(path: string): void {
    const entries: string[][] = PrivateFolder.run("getfacl", ["-p", "--omit-header", path])
      .split("\n")
      .map(t => t.split("#")[0]?.trim() ?? String.empty)
      .filter(t => t !== String.empty)
      .map(t => t.split(":"));
    const mask: string = entries.find(t => t[0] === "mask")?.[2] ?? "rwx";
    const granted: string[] = entries
      .filter(t => t[0] !== "mask" && !(t[0] === "user" && t[1] === String.empty) && !t[0]?.startsWith("default"))
      .filter(t => [...t[2] ?? String.empty].some((permission, index) => permission !== "-" && (t[0] === "other" || mask[index] !== "-")))
      .map(t => t.join(":"));
    assert.deepEqual(granted, [], `Others can read ${path}.`);
  }

  private static has(program: string): boolean {
    return Object.isUndefined(spawnSync(program, ["--version"], { encoding: "utf8", timeout: PrivateFolder.waitMilliseconds }).error);
  }

  private static assertWindowsReaders(paths: readonly string[]): void {
    const system: string = join(process.env["SystemRoot"] ?? String.empty, "System32");
    const [name = String.empty, account = String.empty]: string[] = PrivateFolder.run(join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"])
      .trim()
      .split(",")
      .map(t => t.replaceAll("\"", String.empty));
    const administrators: string = PrivateFolder.run(join(system, "whoami.exe"), ["/groups", "/fo", "csv", "/nh"])
      .split(/\r?\n/u)
      .map(t => t.split(",").map(column => column.replaceAll("\"", String.empty)))
      .find(t => t[2] === PrivateFolder.administratorsSid)?.[0] ?? String.empty;
    const saved: string = mkdtempSync(join(tmpdir(), "noldova-acl-"));
    try {
      paths.forEach((path, index) => {
        const file: string = join(saved, `${index}.txt`);
        PrivateFolder.run(join(system, "icacls.exe"), [path, "/save", file]);
        const sddl: string = readFileSync(file, "utf16le").split(/\r?\n/u).filter(t => t !== String.empty)[1] ?? String.empty;
        const entry: string = PrivateFolder.entryOf(system, path);
        const owner: string = PrivateFolder.ownerOf(entry, basename(path));
        const readers: readonly string[] = [...sddl.slice(sddl.indexOf("D:")).matchAll(PrivateFolder.sddlEntry)]
          .map(t => (t[1] ?? String.empty).split(";"))
          .filter(t => t[0] === "A")
          .map(t => PrivateFolder.sidOf(t[5] ?? String.empty, account));
        assert.ok(PrivateFolder.isOwnedBy(owner, [name, administrators]), `${path} is owned by ${owner}, not ${name}: ${entry}`);
        assert.ok(readers.includes(account) || readers.includes("S-1-3-4"), `${account} can't read ${path}: ${sddl}`);
        assert.deepEqual([...new Set(readers)].filter(t => t !== account && !PrivateFolder.windowsReaders.includes(t)), [], `Others can read ${path}: ${sddl}`);
      });
    }
    finally {
      rmSync(saved, { recursive: true, force: true });
    }
  }

  public static ownerOf(entry: string, name: string): string {
    return entry.slice(0, entry.length - name.length).slice(-PrivateFolder.ownerColumnWidth).trim();
  }

  public static isOwnedBy(owner: string, names: readonly string[]): boolean {
    return owner !== String.empty && names.some(t => t.slice(0, PrivateFolder.ownerColumnWidth).trimEnd().toLowerCase() === owner.toLowerCase());
  }

  private static entryOf(system: string, path: string): string {
    const name: string = basename(path);
    return PrivateFolder.run(join(system, "cmd.exe"), ["/d", "/c", "dir", "/q", "/a", dirname(path)])
      .split(/\r?\n/u)
      .find(t => t.endsWith(name) && t.at(-(name.length + PrivateFolder.ownerColumnWidth + 1)) === " ") ?? String.empty;
  }

  private static sidOf(text: string, account: string): string {
    return text === "LA" && account.endsWith("-500") ? account : PrivateFolder.sddlSids.get(text) ?? text;
  }

  private static run(file: string, args: readonly string[], timeoutMilliseconds: number = PrivateFolder.waitMilliseconds): string {
    const environment: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(t => t[0].toLowerCase() !== "psmodulepath"));
    const result: SpawnSyncReturns<string> = spawnSync(file, args, { encoding: "utf8", timeout: timeoutMilliseconds, env: environment });
    assert.equal(result.status, 0, `${file} ${args.join(" ")} failed${Object.isNull(result.signal) ? String.empty : `, ended by ${result.signal}`}: ${result.error?.message ?? String.empty}${result.stdout}${result.stderr}`);
    return result.stdout;
  }
}
