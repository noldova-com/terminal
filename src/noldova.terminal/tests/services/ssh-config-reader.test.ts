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

import type { SshConfig } from "../../src/models/ssh-config.ts";
import { FileSystemReader } from "../../src/services/file-system.reader.ts";
import { SshConfigReader } from "../../src/services/ssh-config-reader.ts";

const homes: string[] = [];

async function homeWithAsync(files: Readonly<Record<string, string>>): Promise<string> {
  const home: string = await mkdtemp(path.join(tmpdir(), "terminal-ssh-"));
  homes.push(home);
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(home, name)), { recursive: true });
    await writeFile(path.join(home, name), text);
  }
  return home;
}

function readAsync(home: string): Promise<SshConfig> {
  return new SshConfigReader(new FileSystemReader(), home).readAsync();
}

function configOf(home: string, ...names: string[]): string {
  return path.join(home, ".ssh", ...names);
}

afterEach(async () => {
  for (const home of homes.splice(0))
    await rm(home, { recursive: true, force: true });
});

describe("SshConfigReader", () => {
  it("reads no hosts, and watches only the config's path, when the person has no SSH config", async () => {
    const home: string = await homeWithAsync({});

    const config: SshConfig = await readAsync(home);

    assert.deepEqual(config.hosts, []);
    assert.deepEqual(config.paths, [configOf(home, "config")]);
  });

  it("reads every alias of a Host line, in order and once each, with the keyword in any case and an equals sign before the patterns", async () => {
    const home: string = await homeWithAsync({ ".ssh/config": "Host build  deploy\r\n  HostName 192.0.2.1\r\nHOST\tstaging build\nhost=lab\nHost = spare\n" });

    assert.deepEqual((await readAsync(home)).hosts, ["build", "deploy", "staging", "lab", "spare"]);
  });

  it("skips patterns with * or ?, negated hosts, names that start like an option and names too long for a shell id", async () => {
    const longest: string = "h".repeat(196);
    const home: string = await homeWithAsync({ ".ssh/config": `Host * web-? !old -oProxyCommand=x kept *.example.com\nHost ${longest} ${longest}h\n` });

    assert.deepEqual((await readAsync(home)).hosts, ["kept", longest]);
  });

  it("ignores comment lines, and a word that starts with # ends the line", async () => {
    const home: string = await homeWithAsync({ ".ssh/config": "# Host hidden\n   # Host indented\nHost first # second third\nHost a#b\n\n" });

    assert.deepEqual((await readAsync(home)).hosts, ["first", "a#b"]);
  });

  it("reads quoted aliases and escaped quotes and spaces, one that is a whole name, drops an empty one and skips a line whose quote never ends", async () => {
    const home: string = await homeWithAsync({ ".ssh/config": `Host "two words" 'single' "say \\"hi\\"" back\\ slash ends\\ "" \\" tail\\\nHost "open\n` });

    assert.deepEqual((await readAsync(home)).hosts, ["two words", "single", "say \"hi\"", "back slash", "ends ", "\"", "tail\\"]);
  });

  it("adds nothing for a Match block and reads the Host line after it", async () => {
    const home: string = await homeWithAsync({ ".ssh/config": "Match host build exec \"test -f x\"\n  User ops\nMatch all\nHost after\n" });

    assert.deepEqual((await readAsync(home)).hosts, ["after"]);
  });

  it("follows Include lines where they stand: relative to ~/.ssh, from the home folder with ~/, and absolute, several on one line", async () => {
    const home: string = await homeWithAsync({
      ".ssh/work.conf": "Host work\nInclude nested\n",
      ".ssh/nested": "Host nested\n",
      "shared/hosts": "Host shared\n",
      "absolute/hosts": "Host absolute\n"
    });
    await writeFile(configOf(home, "config"), `Host first\nInclude work.conf ~/shared/hosts\nInclude "${path.join(home, "absolute", "hosts")}"\nHost last\n`);

    const config: SshConfig = await readAsync(home);

    assert.deepEqual(config.hosts, ["first", "work", "nested", "shared", "absolute", "last"]);
    assert.deepEqual(config.paths, [configOf(home, "config"), configOf(home, "work.conf"), configOf(home, "nested"), path.join(home, "shared", "hosts"),
      path.join(home, "absolute", "hosts")]);
  });

  it("expands an Include glob in name order, skipping hidden files unless the pattern asks for them, folders and names it doesn't match", async () => {
    const home: string = await homeWithAsync({
      ".ssh/config": "Include conf.d/*.conf conf.d/.h* conf.d/?.extra\n",
      ".ssh/conf.d/b.conf": "Host b\n",
      ".ssh/conf.d/a.conf": "Host a\n",
      ".ssh/conf.d/aconf": "Host not-a-match\n",
      ".ssh/conf.d/.hidden.conf": "Host hidden\n",
      ".ssh/conf.d/folder.conf/inner": "Host inner\n",
      ".ssh/conf.d/c.extra": "Host extra\n",
      ".ssh/conf.d/cc.extra": "Host too-long\n"
    });

    const config: SshConfig = await readAsync(home);

    assert.deepEqual(config.hosts, ["a", "b", "hidden", "extra"]);
    assert.ok(config.paths.includes(configOf(home, "conf.d")));
  });

  it("expands a glob in a folder's name and reads the matching file in each folder", async () => {
    const home: string = await homeWithAsync({
      ".ssh/config": "Include teams/*/config\n",
      ".ssh/teams/web/config": "Host web\n",
      ".ssh/teams/data/config": "Host data\n",
      ".ssh/teams/empty/other": "Host other\n"
    });

    const config: SshConfig = await readAsync(home);

    assert.deepEqual(config.hosts, ["data", "web"]);
    assert.ok(config.paths.includes(configOf(home, "teams")));
  });

  it("stops following Include lines 16 files deep, so a file that includes itself ends", async () => {
    const home: string = await homeWithAsync({ ".ssh/config": "Host loop\nInclude config\n" });

    const config: SshConfig = await readAsync(home);

    assert.deepEqual(config.hosts, ["loop"]);
    assert.deepEqual(config.paths, [configOf(home, "config")]);
  });

  it("reads nothing from an Include that names a folder or a file that is missing", async () => {
    const home: string = await homeWithAsync({ ".ssh/config": "Include conf.d missing\nHost kept\n", ".ssh/conf.d/hosts": "Host inside\n" });

    assert.deepEqual((await readAsync(home)).hosts, ["kept"]);
  });
});
