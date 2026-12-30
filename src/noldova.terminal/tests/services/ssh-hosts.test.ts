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

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { afterEach, describe, it, vi } from "vitest";

import { FileSystemReader } from "../../src/services/file-system.reader.ts";
import { SshHosts } from "../../src/services/ssh-hosts.ts";
import { CodedError } from "../fixtures/coded-error.fixture.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";

class UnreadableFileSystem extends FakeFileSystemReader {
  public override readTextOrNullAsync(): Promise<string | null> {
    return Promise.reject(new CodedError("The disk failed.", "EIO"));
  }
}

const opened: SshHosts[] = [];
const homes: string[] = [];
const changeTimeout: { timeout: number } = { timeout: 15_000 };

async function homeAsync(): Promise<string> {
  const home: string = await mkdtemp(path.join(tmpdir(), "terminal-ssh-hosts-"));
  homes.push(home);
  await mkdir(path.join(home, ".ssh"));
  return home;
}

function hostsOf(home: string, log: FakeModuleLog = new FakeModuleLog()): SshHosts {
  const hosts: SshHosts = new SshHosts(new FileSystemReader(), home, log);
  opened.push(hosts);
  return hosts;
}

function writeConfigAsync(home: string, text: string, name: string = "config"): Promise<void> {
  return writeFile(path.join(home, ".ssh", name), text);
}

afterEach(async () => {
  for (const hosts of opened.splice(0))
    hosts.close();
  for (const home of homes.splice(0))
    await rm(home, { recursive: true, force: true });
});

describe("SshHosts", () => {
  it("reads the hosts again, and tells its listeners, once a missing config is written", async () => {
    const home: string = await homeAsync();
    const hosts: SshHosts = hostsOf(home);
    const changed: string[][] = [];
    hosts.onChanged(() => void hosts.readAsync().then(t => changed.push([...t])));

    assert.deepEqual(await hosts.readAsync(), []);
    await writeConfigAsync(home, "Host lab\n");

    await vi.waitFor(() => assert.deepEqual(changed.at(-1), ["lab"]), changeTimeout);
  });

  it("tells its listeners when a host is added or renamed, in the config or in a file it includes, and not when a read finds the same hosts", async () => {
    const home: string = await homeAsync();
    await writeConfigAsync(home, "Host lab\nInclude work\n");
    await writeConfigAsync(home, "Host build\n", "work");
    const hosts: SshHosts = hostsOf(home);
    let calls: number = 0;
    hosts.onChanged(() => calls++);

    assert.deepEqual(await hosts.readAsync(), ["lab", "build"]);
    assert.deepEqual(await hosts.readAsync(), ["lab", "build"]);
    assert.equal(calls, 0);

    await writeConfigAsync(home, "Host build deploy\n", "work");
    await vi.waitFor(() => assert.equal(calls, 1), changeTimeout);
    await writeConfigAsync(home, "Host lab\nInclude work\n# comment\n");
    await writeConfigAsync(home, "Host build release\n", "work");
    await vi.waitFor(() => assert.equal(calls, 2), changeTimeout);
    assert.deepEqual(await hosts.readAsync(), ["lab", "build", "release"]);
  });

  it("stops following a file once the config no longer includes it", async () => {
    const home: string = await homeAsync();
    await writeConfigAsync(home, "Include work\n");
    await writeConfigAsync(home, "Host build\n", "work");
    const hosts: SshHosts = hostsOf(home);
    let calls: number = 0;
    hosts.onChanged(() => calls++);
    assert.deepEqual(await hosts.readAsync(), ["build"]);

    await writeConfigAsync(home, "Host lab\n");
    await vi.waitFor(() => assert.equal(calls, 1), changeTimeout);
    await writeConfigAsync(home, "Host lab\nHost spare\n");

    await vi.waitFor(() => assert.equal(calls, 2), changeTimeout);
    assert.deepEqual(await hosts.readAsync(), ["lab", "spare"]);
  });

  it("stops telling a listener that stopped listening, and reads the hosts still", async () => {
    const home: string = await homeAsync();
    await writeConfigAsync(home, "Host lab\n");
    const hosts: SshHosts = hostsOf(home);
    const stop: () => void = hosts.onChanged(() => assert.fail("The stopped listener was told."));

    stop();

    assert.deepEqual(await hosts.readAsync(), ["lab"]);
  });

  it("reads no hosts once closed", async () => {
    const home: string = await homeAsync();
    await writeConfigAsync(home, "Host lab\n");
    const hosts: SshHosts = hostsOf(home);
    hosts.onChanged(() => assert.fail("A closed SshHosts told a listener."));

    hosts.close();

    assert.deepEqual(await hosts.readAsync(), []);
  });

  it("reads no hosts, and writes why to the log, when the config can't be read", async () => {
    const log: FakeModuleLog = new FakeModuleLog();
    const fileSystem: UnreadableFileSystem = new UnreadableFileSystem();
    const hosts: SshHosts = new SshHosts(fileSystem, "home", log);
    opened.push(hosts);

    assert.deepEqual(await hosts.readAsync(), []);
    assert.deepEqual(log.callsOf("write").map(t => t[0]), ["The SSH configuration could not be read, so the new-terminal menu shows no SSH hosts: The disk failed."]);
  });
});
