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
import { describe, it } from "vitest";

import { Resources } from "../../src/resources.ts";
import { CompletionSource } from "../../src/services/completion-source.ts";
import { ShellAdapters } from "../../src/services/shell-adapters.ts";
import { FakeCommandRunner } from "../fixtures/fake-command-runner.fixture.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";

class ShellCase {
  public readonly kind: TerminalShellKind;
  public readonly ownName: string;
  public readonly shellNames: ReadonlySet<string> | null;

  public constructor(kind: TerminalShellKind, ownName: string, shellNames: ReadonlySet<string> | null) {
    this.kind = kind;
    this.ownName = ownName;
    this.shellNames = shellNames;
  }
}

const SHELLS: readonly ShellCase[] = [
  new ShellCase(TerminalShellKind.PowerShell, "Get-ChildItem", null),
  new ShellCase(TerminalShellKind.Bash, "mkcd", new Set<string>(["mkcd"])),
  new ShellCase(TerminalShellKind.Zsh, "mkcd", new Set<string>(["mkcd"]))
];

const ENVIRONMENT: Readonly<Record<string, string>> = { PATH: "/usr/bin" };

class CaseFixture {
  public readonly fileSystem: FakeFileSystemReader = new FakeFileSystemReader();
  public readonly source: CompletionSource = new CompletionSource(this.fileSystem, new FakeCommandRunner(), "linux", "/home/a", new FakeModuleLog());

  public constructor() {
    this.fileSystem.files.set("/work/setup.sh", "");
    this.fileSystem.folders.add("/work/src");
    this.fileSystem.files.set("/work/src/main.ts", "");
    this.fileSystem.files.set("/usr/bin/git", "");
  }

  public async labelsAsync(shell: ShellCase, line: string): Promise<readonly string[]> {
    const completion: TerminalCompletion = await this.source.completeAsync("s1", shell.kind, line, line.length, "/work", ENVIRONMENT, shell.shellNames, null);
    return completion.items.map(t => `${t.kind} ${t.label}`);
  }
}

describe("ShellAdapters", () => {
  describe.each(SHELLS)("gives a $kind shell the same suggestions", shell => {
    it("lists the folders and files of the folder being typed", async () => {
      const fixture: CaseFixture = new CaseFixture();

      assert.deepEqual([await fixture.labelsAsync(shell, "cat s"), await fixture.labelsAsync(shell, "cat src/")],
        [[`${TerminalCompletionKind.File} setup.sh`, `${TerminalCompletionKind.Folder} src/`], [`${TerminalCompletionKind.File} main.ts`]]);
    });

    it("lists the programs on PATH and the names only the shell knows for a command's first word", async () => {
      const fixture: CaseFixture = new CaseFixture();

      assert.deepEqual([await fixture.labelsAsync(shell, "gi"), await fixture.labelsAsync(shell, shell.ownName.slice(0, -2))],
        [[`${TerminalCompletionKind.Command} git`], [`${TerminalCompletionKind.Command} ${shell.ownName}`]]);
    });

    it("adds the options the shell gives for a command, after the files", async () => {
      const fixture: CaseFixture = new CaseFixture();
      const line: string = "ls -";
      const completion: TerminalCompletion = await fixture.source.completeAsync("s1", shell.kind, line, line.length, "/work", ENVIRONMENT, shell.shellNames, null);

      assert.deepEqual(fixture.source.addOptions(completion, shell.kind, line, line.length, ["-a", "--all"]).items.map(t => t.label), ["--all", "-a"]);
    });
  });

  it("has an adapter for every shell kind but those still waiting for theirs", () => {
    const adapters: ShellAdapters = new ShellAdapters(false);

    assert.deepEqual(Object.values(TerminalShellKind).filter(t => Object.isNull(adapters.of(t))),
      [TerminalShellKind.CommandPrompt, TerminalShellKind.Fish, TerminalShellKind.Wsl, TerminalShellKind.Other]);
    assert.deepEqual(SHELLS.map(t => t.kind).sort(), Object.values(TerminalShellKind).filter(t => !Object.isNull(adapters.of(t))).sort());
  });

  it("asks PowerShell and zsh for options with their own keys, and bash for none", () => {
    const adapters: ShellAdapters = new ShellAdapters(false);

    assert.deepEqual([TerminalShellKind.PowerShell, TerminalShellKind.Zsh, TerminalShellKind.Bash].map(t => adapters.of(t)?.optionsKeys),
      [Resources.powerShellOptionsKeys, Resources.zshOptionsKeys, null]);
  });

  it("moves PowerShell and zsh to a folder with their own keys, and bash with none", () => {
    const adapters: ShellAdapters = new ShellAdapters(false);

    assert.deepEqual([TerminalShellKind.PowerShell, TerminalShellKind.Zsh, TerminalShellKind.Bash].map(t => adapters.of(t)?.folderKeys),
      [Resources.powerShellFolderKeys, Resources.zshFolderKeys, null]);
  });
});
