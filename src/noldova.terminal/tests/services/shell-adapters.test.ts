/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import assert from "node:assert/strict";

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { TerminalCompletion, TerminalCompletionKind, TerminalShellKind } from "@noldova/terminal.protocol";
import { describe, it, vi } from "vitest";

import { Shell } from "../../src/models/shell.ts";
import { Resources } from "../../src/resources.ts";
import { CompletionSource } from "../../src/services/completion-source.ts";
import { ShellAdapters } from "../../src/services/shell-adapters.ts";
import { FakeCommandRunner } from "../fixtures/fake-command-runner.fixture.ts";
import { FakeDriveReader } from "../fixtures/fake-drive-reader.fixture.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";
import { RecordedRun } from "../fixtures/recorded-run.fixture.ts";
import { ShellFixture } from "../fixtures/shell.fixture.ts";

class ShellCase {
  public readonly shell: Shell;
  public readonly platform: string;
  public readonly ownName: string;
  public readonly shellNames: ReadonlySet<string> | null;
  public readonly root: string;

  public constructor(shell: Shell, platform: string, ownName: string, shellNames: ReadonlySet<string> | null, root: string = String.empty) {
    this.shell = shell;
    this.platform = platform;
    this.ownName = ownName;
    this.shellNames = shellNames;
    this.root = root;
  }

  public get kind(): TerminalShellKind {
    return this.shell.kind;
  }

  public toLocal(value: string): string {
    return this.root === String.empty ? value : `${this.root}${value.replaceAll("/", "\\")}`;
  }

  public toRun(file: string, args: readonly string[]): RecordedRun {
    return this.root === String.empty
      ? new RecordedRun(file, args, Resources.completionCommandMilliseconds)
      : new RecordedRun(this.shell.file, [...this.shell.args, "--exec", file, ...args], Resources.completionCommandMilliseconds);
  }
}

const WSL_ROOT: string = "\\\\wsl.localhost\\Ubuntu";

const SHELLS: readonly ShellCase[] = [
  new ShellCase(new Shell("pwsh", "PowerShell", TerminalShellKind.PowerShell, "/usr/bin/pwsh", [], false), "linux", "Get-ChildItem", null),
  new ShellCase(new Shell("bash", "Bash", TerminalShellKind.Bash, "/bin/bash", [], false), "linux", "mkcd", new Set<string>(["mkcd"])),
  new ShellCase(new Shell("zsh", "Zsh", TerminalShellKind.Zsh, "/bin/zsh", [], false), "linux", "mkcd", new Set<string>(["mkcd"])),
  new ShellCase(new Shell("wsl-Ubuntu", "Ubuntu", TerminalShellKind.Wsl, "C:\\Windows\\System32\\wsl.exe", ["-d", "Ubuntu"], false), "win32", "mkcd",
    new Set<string>(["mkcd"]), WSL_ROOT)
];

const ENVIRONMENT: Readonly<Record<string, string>> = { PATH: "/usr/bin", HOME: "/home/a" };

class CaseFixture {
  public readonly fileSystem: FakeFileSystemReader = new FakeFileSystemReader();
  public readonly runner: FakeCommandRunner = new FakeCommandRunner();
  public readonly source: CompletionSource;
  private readonly shell: ShellCase;

  public constructor(shell: ShellCase) {
    this.shell = shell;
    this.source = new CompletionSource(this.fileSystem, this.runner, shell.platform, "/home/a", new FakeModuleLog(), new FakeDriveReader());
    this.fileSystem.files.set(shell.toLocal("/work/setup.sh"), String.empty);
    this.fileSystem.folders.add(shell.toLocal("/work/src"));
    this.fileSystem.files.set(shell.toLocal("/work/src/main.ts"), String.empty);
    this.fileSystem.files.set(shell.toLocal("/usr/bin/git"), String.empty);
    this.fileSystem.files.set(shell.toLocal("/home/a/notes.md"), String.empty);
  }

  public async labelsAsync(line: string): Promise<readonly string[]> {
    const completion: TerminalCompletion = await this.source.completeAsync("s1", this.shell.shell, line, line.length, "/work", ENVIRONMENT, this.shell.shellNames, null);
    return completion.items.map(t => `${t.kind} ${t.label}`);
  }
}

describe("ShellAdapters", () => {
  describe.each(SHELLS)("gives a $kind shell the same suggestions", shell => {
    it("lists the folders and files of the folder being typed", async () => {
      const fixture: CaseFixture = new CaseFixture(shell);

      assert.deepEqual([await fixture.labelsAsync("cat s"), await fixture.labelsAsync("cat src/")],
        [[`${TerminalCompletionKind.File} setup.sh`, `${TerminalCompletionKind.Folder} src/`], [`${TerminalCompletionKind.File} main.ts`]]);
    });

    it("lists the programs on PATH and the names only the shell knows for a command's first word", async () => {
      const fixture: CaseFixture = new CaseFixture(shell);

      assert.deepEqual([await fixture.labelsAsync("gi"), await fixture.labelsAsync(shell.ownName.slice(0, -2))],
        [[`${TerminalCompletionKind.Command} git`], [`${TerminalCompletionKind.Command} ${shell.ownName}`]]);
    });

    it("adds the options the shell gives for a command, after the files", async () => {
      const fixture: CaseFixture = new CaseFixture(shell);
      const line: string = "ls -";
      const completion: TerminalCompletion = await fixture.source.completeAsync("s1", shell.shell, line, line.length, "/work", ENVIRONMENT, shell.shellNames, null);

      assert.deepEqual(fixture.source.addOptions(completion, shell.shell, line, line.length, ["-a", "--all"]).items.map(t => t.label), ["--all", "-a"]);
    });

    it("lists the home folder's files after ~/", async () => {
      const fixture: CaseFixture = new CaseFixture(shell);

      assert.deepEqual(await fixture.labelsAsync("cat ~/"), [`${TerminalCompletionKind.File} notes.md`]);
    });

    it("lists git's branches, running git where the shell runs it", async () => {
      const fixture: CaseFixture = new CaseFixture(shell);
      const run: RecordedRun = shell.toRun("/usr/bin/git", ["-C", "/work", ...Resources.gitBranchArguments]);
      fixture.runner.answers.set(run.file, "refs/heads/main\n");

      assert.deepEqual([await fixture.labelsAsync("git switch "), fixture.runner.runs], [[`${TerminalCompletionKind.Branch} main`], [run]]);
    });

    it("lists nothing for a folder that doesn't answer by the deadline, rather than waiting for it", async () => {
      vi.useFakeTimers();
      try {
        const fixture: CaseFixture = new CaseFixture(shell);
        const stalled: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        fixture.fileSystem.stalled.set(shell.toLocal("/work/src"), stalled.promise);
        const listing: Promise<readonly string[]> = fixture.labelsAsync("cat src/");
        await vi.advanceTimersByTimeAsync(Resources.completionReadMilliseconds);

        assert.deepEqual(await listing, []);
        stalled.resolve();
      }
      finally {
        vi.useRealTimers();
      }
    });
  });

  it("has an adapter for every shell kind but those still waiting for theirs", () => {
    const adapters: ShellAdapters = new ShellAdapters(false);

    assert.deepEqual(Object.values(TerminalShellKind).filter(t => Object.isNull(adapters.of(ShellFixture.ofKind(t)))),
      [TerminalShellKind.Other]);
    assert.deepEqual([...SHELLS.map(t => t.kind), TerminalShellKind.Fish, TerminalShellKind.CommandPrompt].sort(), Object.values(TerminalShellKind)
      .filter(t => !Object.isNull(adapters.of(ShellFixture.ofKind(t))))
      .sort());
  });

  it("gives each WSL distribution an adapter of its own, the same one each time", () => {
    const adapters: ShellAdapters = new ShellAdapters(true);

    assert.equal(adapters.of(ShellFixture.ofDistribution("Ubuntu")), adapters.of(ShellFixture.ofDistribution("Ubuntu")));
    assert.notEqual(adapters.of(ShellFixture.ofDistribution("Ubuntu")), adapters.of(ShellFixture.ofDistribution("Debian")));
  });

  it("reads Git Bash's own paths in the folder Git is installed in, and none for a bash elsewhere", () => {
    const adapters: ShellAdapters = new ShellAdapters(true);
    const etcOf: (file: string) => string | null | undefined = t => adapters.of(ShellFixture.ofBash(t))?.toLocalPath("/etc", null);

    assert.deepEqual(["C:\\Program Files\\Git\\bin\\bash.exe", "D:\\Tools\\Git\\usr\\bin\\bash.exe", "C:\\Git\\BIN\\bash.exe", "C:\\Windows\\System32\\bash.exe",
      "bash.exe", "\\bin\\bash.exe"].map(etcOf), ["C:\\Program Files\\Git\\etc", "D:\\Tools\\Git\\etc", "C:\\Git\\etc", null, null, null]);
    assert.equal(adapters.of(ShellFixture.ofBash("C:\\Git\\bin\\bash.exe")), adapters.of(ShellFixture.ofBash("C:\\Git\\bin\\bash.exe")));
  });

  it("asks PowerShell, zsh and fish for options with their own keys, and bash for none", () => {
    const adapters: ShellAdapters = new ShellAdapters(false);

    assert.deepEqual([TerminalShellKind.PowerShell, TerminalShellKind.Zsh, TerminalShellKind.Fish, TerminalShellKind.Bash]
      .map(t => adapters.of(ShellFixture.ofKind(t))?.optionsKeys),
      [Resources.powerShellOptionsKeys, Resources.zshOptionsKeys, Resources.fishOptionsKeys, null]);
  });

  it("asks only a WSL distribution itself which names are missing", () => {
    const adapters: ShellAdapters = new ShellAdapters(false);

    assert.deepEqual(Object.values(TerminalShellKind).filter(t => !Object.isNull(adapters.of(ShellFixture.ofKind(t))?.toMissingCall(["gti"], "/bin", null) ?? null)),
      [TerminalShellKind.Wsl]);
  });

  it("moves PowerShell and zsh to a folder with their own keys, and bash with none", () => {
    const adapters: ShellAdapters = new ShellAdapters(false);

    assert.deepEqual([TerminalShellKind.PowerShell, TerminalShellKind.Zsh, TerminalShellKind.Bash].map(t => adapters.of(ShellFixture.ofKind(t))?.folderKeys),
      [Resources.powerShellFolderKeys, Resources.zshFolderKeys, null]);
  });
});
