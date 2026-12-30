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
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

import { FakeModuleLog, FakeRuntimePartContext } from "@noldova/desktop.runtime/testing";
import { type TerminalCompletion, TerminalShellKind } from "@noldova/terminal.protocol";
import { afterEach, describe, it } from "vitest";

import { CommandRunner } from "../../src/services/command-runner.ts";
import { CompletionSource } from "../../src/services/completion-source.ts";
import { FileSystemReader } from "../../src/services/file-system.reader.ts";
import { FakeDriveReader } from "../fixtures/fake-drive-reader.fixture.ts";
import { ShellFixture } from "../fixtures/shell.fixture.ts";
import { SpawnedPrograms } from "../fixtures/spawned-programs.fixture.ts";

const HAS_GIT: boolean = spawnSync("git", ["--version"], { stdio: "ignore", windowsHide: true }).status === 0;
const KIND: TerminalShellKind = process.platform === "win32" ? TerminalShellKind.PowerShell : TerminalShellKind.Bash;

describe("CompletionSource with this computer's git", () => {
  let programs: SpawnedPrograms = new SpawnedPrograms();

  afterEach(async () => {
    await programs.stopAllAsync();
    programs = new SpawnedPrograms();
  });

  it("lists a repository's remotes after push, that remote's branches after pull, and its branches before paths after diff", async context => {
    if (!HAS_GIT)
      return context.skip("git is not installed.");
    const root: string = await mkdtemp(path.join(tmpdir(), "completion git "));
    try {
      const upstream: string = path.join(root, "upstream");
      const work: string = path.join(root, "work");
      await mkdir(upstream);
      git(upstream, "init", "--initial-branch=main");
      await writeFile(path.join(upstream, "readme.md"), "a");
      git(upstream, "add", "readme.md");
      git(upstream, "-c", "user.name=Spec", "-c", "user.email=spec@example.com", "commit", "-m", "first");
      git(upstream, "branch", "release/1");
      git(root, "clone", "--origin", "upstream", upstream, work);
      git(work, "branch", "topic");
      const runtime: FakeRuntimePartContext = new FakeRuntimePartContext();
      runtime.answer("startProcessAsync", t => programs.startAsync(t));
      const source: CompletionSource = new CompletionSource(new FileSystemReader(), new CommandRunner(runtime), process.platform, homedir(), new FakeModuleLog(), new FakeDriveReader());
      const environment: Readonly<Record<string, string>> = { PATH: process.env["PATH"] ?? process.env["Path"] ?? "" };
      const labels = async (line: string): Promise<readonly (readonly [string, string])[]> => {
        const completion: TerminalCompletion = await source.completeAsync("s1", ShellFixture.ofKind(KIND), line, line.length, work, environment, null, null);
        return completion.items.map(t => [t.label, t.kind] as const);
      };

      assert.deepEqual(await labels("git push "), [["upstream", "Remote"]]);
      assert.deepEqual(await labels("git push upstream "), [["main", "Branch"], ["topic", "Branch"]]);
      assert.deepEqual(await labels("git pull upstream "), [["main", "Branch"], ["release/1", "Branch"]]);
      assert.deepEqual(await labels("git diff re"), [["readme.md", "File"]]);
      assert.deepEqual(await labels("git diff "), [["main", "Branch"], ["topic", "Branch"], ["upstream/main", "Branch"], ["upstream/release/1", "Branch"],
        ["readme.md", "File"]]);
    }
    finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

function git(folder: string, ...args: readonly string[]): void {
  const ran: SpawnSyncReturns<string> = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8", windowsHide: true });
  if (ran.status !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${ran.stderr}`);
}
