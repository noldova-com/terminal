/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { ProcessExit } from "@noldova/desktop.runtime";
import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { TerminalCompletion, TerminalCompletionItem, TerminalCompletionKind, TerminalShellKind, type TerminalMissingCommands } from "@noldova/terminal.protocol";
import { describe, it, type MockInstance, vi } from "vitest";

import { MarkKind } from "../../src/enums/mark-kind.ts";
import { CommandExitedException } from "../../src/exceptions/command-exited.exception.ts";
import { CommandNotStartedException } from "../../src/exceptions/command-not-started.exception.ts";
import { CommandTimedOutException } from "../../src/exceptions/command-timed-out.exception.ts";
import { ShellMark } from "../../src/models/shell-mark.ts";
import { Resources } from "../../src/resources.ts";
import { CommandTracker } from "../../src/services/command-tracker.ts";
import { CompletionSource } from "../../src/services/completion-source.ts";
import { CodedError } from "../fixtures/coded-error.fixture.ts";
import { FakeCommandRunner } from "../fixtures/fake-command-runner.fixture.ts";
import { FakeDriveReader } from "../fixtures/fake-drive-reader.fixture.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";
import { RecordedRun } from "../fixtures/recorded-run.fixture.ts";
import { ShellFixture } from "../fixtures/shell.fixture.ts";

class Choice {
  public readonly text: string;
  public readonly label: string;
  public readonly kind: string;

  public constructor(text: string, label: string, kind: string) {
    this.text = text;
    this.label = label;
    this.kind = kind;
  }
}

class Completion {
  public readonly replaceFrom: number;
  public readonly choices: readonly Choice[];
  public readonly isCutShort: boolean;

  public constructor(replaceFrom: number, choices: readonly Choice[], isCutShort: boolean = false) {
    this.replaceFrom = replaceFrom;
    this.choices = choices;
    this.isCutShort = isCutShort;
  }
}

const PWSH: string = "/usr/bin/pwsh";

class SourceFixture {
  public readonly fileSystem: FakeFileSystemReader = new FakeFileSystemReader();
  public readonly runner: FakeCommandRunner = new FakeCommandRunner();
  public readonly log: FakeModuleLog = new FakeModuleLog();
  public readonly source: CompletionSource;
  private readonly shells: Map<string, CommandTracker> = new Map<string, CommandTracker>();

  public constructor(platform: string = "linux", homeFolder: string = "/home/a") {
    this.source = new CompletionSource(this.fileSystem, this.runner, platform, homeFolder, this.log, new FakeDriveReader());
  }

  public async completeAsync(line: string, folder: string = "/work", environment: Readonly<Record<string, string>> = {},
    kind: TerminalShellKind = TerminalShellKind.Bash, key: string = "s1", shellNames: ReadonlySet<string> | null = null,
    shellBuiltins: ReadonlySet<string> | null = null): Promise<Completion> {
    const completion: TerminalCompletion = await this.source.completeAsync(key, ShellFixture.ofKind(kind), line, line.length, folder, environment, shellNames, shellBuiltins);
    return new Completion(completion.replaceFrom, completion.items.map(t => new Choice(t.text, t.label, t.kind)), completion.isCutShort);
  }

  public async missingAsync(names: readonly string[], shellNames: readonly string[] | null = [], environment: Readonly<Record<string, string>> = {},
    kind: TerminalShellKind = TerminalShellKind.Bash, key: string = "s1", prompt: number = 1, shell: CommandTracker = this.shellOf(key),
    folder: string = "/work"): Promise<readonly string[]> {
    const missing: TerminalMissingCommands = await this.source.findMissingAsync(key, shell, prompt, ShellFixture.ofKind(kind), folder, names,
      Object.isNull(shellNames) ? null : new Set(shellNames), environment);
    return missing.names;
  }

  public async powerShellMissingAsync(names: readonly string[], shellNames: ReadonlySet<string> | null,
    environment: Readonly<Record<string, string>> = {}, shell: CommandTracker = this.shellOf("s1")): Promise<readonly string[]> {
    return (await this.source.findMissingPowerShellAsync(shell, PWSH, names, shellNames, environment)).names;
  }

  public get lookups(): readonly string[] {
    return this.runner.runs.filter(t => t.file === PWSH).map(t => Buffer.from(t.args.at(-1) ?? String.empty, "base64").toString("utf16le"));
  }

  public shellOf(key: string): CommandTracker {
    const shell: CommandTracker = this.shells.get(key) ?? new CommandTracker(() => String.empty);
    this.shells.set(key, shell);
    return shell;
  }

  public async choicesAsync(line: string, folder?: string, environment?: Readonly<Record<string, string>>,
    kind?: TerminalShellKind): Promise<readonly Choice[]> {
    return (await this.completeAsync(line, folder, environment, kind)).choices;
  }
}

describe("CompletionSource", () => {
  it("gives a shell it doesn't read no choices, at the cursor", async () => {
    const fixture: SourceFixture = new SourceFixture();
    fixture.fileSystem.files.set("/work/setup.sh", String.empty);

    assert.deepEqual(await fixture.completeAsync("cat s", "/work", {}, TerminalShellKind.Other), new Completion(5, []));
  });

  it("lists fish's functions, abbreviations and builtins, and writes a path as fish reads it, a single quote escaped inside single quotes", async () => {
    const fixture: SourceFixture = new SourceFixture();
    fixture.fileSystem.files.set("/work/it's.txt", String.empty);
    fixture.fileSystem.folders.add("/work/my src");

    assert.deepEqual([(await fixture.completeAsync("and fish_c", "/work", {}, TerminalShellKind.Fish, "s1", new Set(["fish_config", "__fish_helper"]), new Set(["cd"]))).choices,
      await fixture.choicesAsync("cat 'it", "/work", {}, TerminalShellKind.Fish),
      await fixture.choicesAsync("cd my", "/work", {}, TerminalShellKind.Fish)], [
      [new Choice("fish_config", "fish_config", "Command")],
      [new Choice("'it\\'s.txt'", "it's.txt", "File")],
      [new Choice("my\\ src/", "my src/", "Folder")]]);
  });

  it("lists no home for a WSL shell that reported none on Windows, rather than the Windows home", async () => {
    const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
    fixture.fileSystem.files.set("C:\\Users\\a\\notes.md", String.empty);

    assert.deepEqual(await fixture.completeAsync("cat ~/", "/work", {}, TerminalShellKind.Wsl), new Completion(4, []));
  });

  it("reads a shell's folder as it is when the shell has no adapter, and through its adapter otherwise", () => {
    const fixture: SourceFixture = new SourceFixture("win32", "C:/Users/a");

    assert.deepEqual([fixture.source.toLocalFolder("/c/work", ShellFixture.ofKind(TerminalShellKind.Other), {}), fixture.source.toLocalFolder("/c/work", ShellFixture.ofKind(TerminalShellKind.Bash), {})],
      ["/c/work", "C:/work".replace("/", Resources.windowsSeparator)]);
  });

  describe("for a command's first word", () => {
    it("invokes quoted PowerShell commands once and leaves arguments and explicit calls alone", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.folders.add("/work/My App");
      fixture.fileSystem.files.set("/work/My App/run.ps1", String.empty);
      fixture.fileSystem.files.set("/usr/bin/My Tool", String.empty);
      const choices = (line: string): Promise<readonly Choice[]> =>
        fixture.choicesAsync(line, "/work", { PATH: "/usr/bin" }, TerminalShellKind.PowerShell);

      assert.deepEqual(await choices("./My"), [new Choice("& './My App/", "My App/", "Folder")]);
      assert.deepEqual(await choices("./My` App/r"), [new Choice("& './My App/run.ps1'", "run.ps1", "File")]);
      assert.deepEqual(await choices("My"), [new Choice("& 'My Tool'", "My Tool", "Command")]);
      for (const line of ["& ./My", "cd ./My", "& './My"])
        assert.deepEqual(await choices(line), [new Choice("'./My App/", "My App/", "Folder")], line);
    });

    it("lists the names the shell reported and each file of the PATH's absolute folders once, sorted, but not their folders", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", String.empty);
      fixture.fileSystem.files.set("/usr/bin/grep", String.empty);
      fixture.fileSystem.files.set("/opt/bin/git", String.empty);
      fixture.fileSystem.folders.add("/usr/bin/gnome");
      fixture.fileSystem.files.set("/usr/bin/ls", String.empty);
      const environment: Record<string, string> = { PATH: "/usr/bin:/opt/bin:bin:/usr/bin" };

      assert.deepEqual(await fixture.completeAsync("g", "/work", environment, TerminalShellKind.Bash, "s1", new Set(["getopts", "git"])), new Completion(0, [
        new Choice("getopts", "getopts", "Command"),
        new Choice("git", "git", "Command"),
        new Choice("grep", "grep", "Command")
      ]));
      assert.deepEqual(await fixture.choicesAsync("cat a | G", "/work", environment), []);
    });

    it("lists only the shell's names without a PATH, each shell its own, but not its helpers, autocd or suffix aliases, and none before it reported them", async () => {
      const fixture: SourceFixture = new SourceFixture();
      const names: ReadonlySet<string> = new Set(["pwd", "_pwd_helper", "__noldova_mark", "*/", "*.txt", "setopt"]);

      assert.deepEqual((await fixture.completeAsync(String.empty, "/work", {}, TerminalShellKind.Bash, "s1", names)).choices, [new Choice("pwd", "pwd", "Command"), new Choice("setopt", "setopt", "Command")]);
      assert.deepEqual((await fixture.completeAsync("setop", "/work", {}, TerminalShellKind.Zsh, "s1", new Set(["setopt"]))).choices, [new Choice("setopt", "setopt", "Command")]);
      assert.deepEqual(await fixture.choicesAsync("pw"), []);
      assert.deepEqual(await fixture.choicesAsync("set-l", "/work", {}, TerminalShellKind.PowerShell), [new Choice("Set-Location", "Set-Location", "Command")]);
    });

    it("lists the builtins a shell reported apart, once each, with no names, as an older Git Bash sends, and after a names reset", async () => {
      const fixture: SourceFixture = new SourceFixture();
      const builtins: ReadonlySet<string> = new Set(["cd", "case", "export"]);

      assert.deepEqual([
        (await fixture.completeAsync("c", "/work", {}, TerminalShellKind.Bash, "s1", null, builtins)).choices,
        (await fixture.completeAsync("c", "/work", {}, TerminalShellKind.Bash, "s1", new Set(["cd", "cdl"]), builtins)).choices
      ], [
        [new Choice("case", "case", "Command"), new Choice("cd", "cd", "Command")],
        [new Choice("case", "case", "Command"), new Choice("cd", "cd", "Command"), new Choice("cdl", "cdl", "Command")]
      ]);
    });

    it("lists paths for a word that starts with a dot or the home folder, or holds a slash", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/run.sh", String.empty);
      fixture.fileSystem.files.set("/work/bin/tool", String.empty);

      assert.deepEqual(await fixture.choicesAsync("./r"), [new Choice("./run.sh", "run.sh", "File")]);
      assert.deepEqual(await fixture.choicesAsync("bin/"), [new Choice("bin/tool", "tool", "File")]);
      assert.deepEqual(await fixture.choicesAsync("~"), []);
    });
  });

  describe("for a path", () => {
    it("lists the files and folders of the working folder, escaped for the line, without hidden names", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/a b.txt", String.empty);
      fixture.fileSystem.files.set("/work/.env", String.empty);
      fixture.fileSystem.folders.add("/work/src");
      fixture.fileSystem.folders.add("/work/.git");

      assert.deepEqual(await fixture.completeAsync("cat "), new Completion(4, [new Choice("a\\ b.txt", "a b.txt", "File"), new Choice("src/", "src/", "Folder")]));
      assert.deepEqual(await fixture.choicesAsync("cat ."), [new Choice(".env", ".env", "File"), new Choice(".git/", ".git/", "Folder")]);
      assert.deepEqual(await fixture.choicesAsync("cat S"), []);
    });

    it("lists a typed folder's names, from the working folder, the root or the home folder, in the quote they were typed in", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.folders.add("/work/src");
      fixture.fileSystem.files.set("/work/src/main.ts", String.empty);
      fixture.fileSystem.files.set("/home/a/notes", String.empty);

      assert.deepEqual(await fixture.completeAsync("cat src/m"), new Completion(4, [new Choice("src/main.ts", "main.ts", "File")]));
      assert.deepEqual(await fixture.choicesAsync("cat ~/"), [new Choice("~/notes", "notes", "File")]);
      assert.deepEqual(await fixture.completeAsync("cd '/work/s"), new Completion(3, [new Choice("'/work/src/", "src/", "Folder")]));
      assert.deepEqual(await fixture.choicesAsync("cat \"src/"), [new Choice("\"src/main.ts\"", "main.ts", "File")]);
    });

    it("reads ~ as the home folder only where bash reads it so, unquoted, and escapes a name's own leading ~", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/home/a/notes", String.empty);
      fixture.fileSystem.folders.add("/work/~");
      fixture.fileSystem.files.set("/work/~/nested", String.empty);
      fixture.fileSystem.files.set("/work/~root", String.empty);

      assert.deepEqual(await fixture.choicesAsync("cat ~/n"), [new Choice("~/notes", "notes", "File")]);
      assert.deepEqual(await fixture.choicesAsync("cat '~/n"), [new Choice("'~/nested'", "nested", "File")]);
      assert.deepEqual(await fixture.choicesAsync("cat \"~/n"), [new Choice("\"~/nested\"", "nested", "File")]);
      assert.deepEqual(await fixture.choicesAsync("cat \\~/n"), [new Choice("\\~/nested", "nested", "File")]);
      assert.deepEqual(await fixture.choicesAsync("cat ~r"), [new Choice("\\~root", "~root", "File")]);
      assert.deepEqual(await fixture.choicesAsync("cat '~/n", "/work", {}, TerminalShellKind.PowerShell), [new Choice("'~/notes'", "notes", "File")]);
    });

    it("escapes a PowerShell path's wildcards and quotes it where a cmdlet's -Path reads them, but not for a native program, another parameter or a command", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/e[1]", String.empty);
      fixture.fileSystem.files.set("/work/t`x", String.empty);
      fixture.fileSystem.files.set("/usr/bin/e[2]", String.empty);

      for (const line of ["Get-Item e", "Get-Item -Path e", "gi -path e", "gci -Recurse -Force e", "gci -Verbose e", "gci -Verbose:$true e",
        "gci -Filter x e", "Copy-Item -Destination d e", "Copy-Item e", "Remove-Item -Force -r e", "gi -Pa e"])
        assert.deepEqual(await fixture.choicesAsync(line, "/work", {}, TerminalShellKind.PowerShell), [new Choice("'e`[1`]'", "e[1]", "File")], line);
      assert.deepEqual(await fixture.choicesAsync("gc \"t", "/work", {}, TerminalShellKind.PowerShell), [new Choice("\"t````x\"", "t`x", "File")]);
      for (const line of ["cat e", "ls e", "rm e", "Get-Item -LiteralPath e", "gi -LP e", "gi -PSPath e", "Copy-Item a e", "Copy-Item -Path a -Destination e",
        "gi -Path a e", "gi -LiteralPath:a e", "Copy-Item -r a e", "gci -f e", "node e"])
        assert.deepEqual(await fixture.choicesAsync(line, "/work", {}, TerminalShellKind.PowerShell), [new Choice("e[1]", "e[1]", "File")], line);
      assert.deepEqual(await fixture.choicesAsync("node t", "/work", {}, TerminalShellKind.PowerShell), [new Choice("'t`x'", "t`x", "File")]);
      assert.deepEqual(await fixture.choicesAsync("e[", "/work", { PATH: "/usr/bin" }, TerminalShellKind.PowerShell), [new Choice("e[2]", "e[2]", "Command")]);
    });

    it("escapes for PowerShell's Windows-only aliases of those cmdlets on Windows", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.files.set("C:\\work\\e[1]", String.empty);

      for (const line of ["cat e", "ls e", "rm e", "rm -r e", "ac e", "cp e", "mv e", "rmdir e", "Get-Item e"])
        assert.deepEqual(await fixture.choicesAsync(line, "C:\\work", {}, TerminalShellKind.PowerShell), [new Choice("'e`[1`]'", "e[1]", "File")], line);
      assert.deepEqual(await fixture.choicesAsync("gi -LiteralPath e", "C:\\work", {}, TerminalShellKind.PowerShell), [new Choice("e[1]", "e[1]", "File")]);
    });

    it("reads a PowerShell path word's wildcard escapes back only where a cmdlet's -Path reads them, so a second Tab lists inside the folder", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/e[1]/in.txt", String.empty);
      fixture.fileSystem.files.set("/work/e`[1`]/out.txt", String.empty);

      assert.deepEqual(await fixture.choicesAsync("gc 'e`[1`]/", "/work", {}, TerminalShellKind.PowerShell), [new Choice("'e`[1`]/in.txt'", "in.txt", "File")]);
      for (const line of ["gc -LiteralPath 'e`[1`]/", "cat 'e`[1`]/", "node 'e`[1`]/"])
        assert.deepEqual(await fixture.choicesAsync(line, "/work", {}, TerminalShellKind.PowerShell), [new Choice("'e`[1`]/out.txt'", "out.txt", "File")], line);
    });

    it("lists what answered once a folder doesn't answer by the list's deadline, and lists nothing more for that terminal until its read ends", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture();
        const stalled: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        fixture.fileSystem.stalled.set("/share/bin", stalled.promise);
        fixture.fileSystem.files.set("/usr/bin/git", String.empty);
        fixture.fileSystem.files.set("/share/bin/gzip", String.empty);
        fixture.fileSystem.files.set("/work/run.sh", String.empty);
        const environment: Readonly<Record<string, string>> = { PATH: "/share/bin:/usr/bin" };

        const first: Promise<Completion> = fixture.completeAsync("gi", "/work", environment);
        let isListed: boolean = false;
        void first.then(() => isListed = true, () => isListed = true);
        await vi.advanceTimersByTimeAsync(999);
        const isListedEarly: boolean = isListed;
        await vi.advanceTimersByTimeAsync(1);
        assert.deepEqual([isListedEarly, await first], [false, new Completion(0, [new Choice("git", "git", "Command")], true)]);
        assert.deepEqual(await fixture.completeAsync("cat r"), new Completion(5, [], true));
        assert.deepEqual(await fixture.completeAsync("cat r", "/work", {}, TerminalShellKind.Bash, "s2"), new Completion(4, [new Choice("run.sh", "run.sh", "File")]));
        assert.deepEqual(fixture.fileSystem.listed, ["/share/bin", "/usr/bin", "/work"]);
        stalled.resolve();
        await vi.advanceTimersByTimeAsync(0);
        assert.deepEqual(await fixture.completeAsync("cat r"), new Completion(4, [new Choice("run.sh", "run.sh", "File")]));
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("joins a read of a folder still under way, so quick Tabs on a folder that never answers start one read, and refuses the terminal until it ends", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture();
        const stalled: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        fixture.fileSystem.stalled.set("/share/bin", stalled.promise);
        fixture.fileSystem.files.set("/usr/bin/git", String.empty);
        const environment: Readonly<Record<string, string>> = { PATH: "/share/bin:/usr/bin" };

        const tabs: Promise<Completion>[] = [1, 2, 3].map(() => fixture.completeAsync("gi", "/work", environment));
        await vi.advanceTimersByTimeAsync(1_000);
        assert.deepEqual(await Promise.all(tabs), [1, 2, 3].map(() => new Completion(0, [new Choice("git", "git", "Command")], true)));
        assert.deepEqual(fixture.fileSystem.listed, ["/share/bin", "/usr/bin"]);
        assert.deepEqual(await fixture.completeAsync("gi", "/work", environment), new Completion(2, [], true));
        stalled.resolve();
        await vi.advanceTimersByTimeAsync(0);
        assert.deepEqual(await fixture.completeAsync("gi", "/work", environment), new Completion(0, [new Choice("git", "git", "Command")]));
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("keeps refusing a terminal while another of its lists still has a read past its deadline, after one list's read ends", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture();
        const first: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        const second: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        fixture.fileSystem.stalled.set("/work/a", first.promise);
        fixture.fileSystem.stalled.set("/work/b", second.promise);
        fixture.fileSystem.files.set("/work/run.sh", String.empty);

        const lists: Promise<Completion>[] = [fixture.completeAsync("cat a/"), fixture.completeAsync("cat b/")];
        await vi.advanceTimersByTimeAsync(1_000);
        assert.deepEqual(await Promise.all(lists), [new Completion(4, [], true), new Completion(4, [], true)]);
        first.resolve();
        await vi.advanceTimersByTimeAsync(0);
        assert.deepEqual(await fixture.completeAsync("cat r"), new Completion(5, [], true));
        second.resolve();
        await vi.advanceTimersByTimeAsync(0);
        assert.deepEqual(await fixture.completeAsync("cat r"), new Completion(4, [new Choice("run.sh", "run.sh", "File")]));
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("lists a folder that answers after every deadline from its late read at the next request, and reads it again 10 seconds after it ended", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture();
        const stalled: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        fixture.fileSystem.stalled.set("/work", stalled.promise);
        fixture.fileSystem.files.set("/work/run.sh", String.empty);
        const whole: Completion = new Completion(4, [new Choice("run.sh", "run.sh", "File")]);

        const late: Promise<Completion> = fixture.completeAsync("cat r");
        await vi.advanceTimersByTimeAsync(1_000);
        const waiting: Completion = await fixture.completeAsync("cat r");
        stalled.resolve();
        await vi.advanceTimersByTimeAsync(0);
        fixture.fileSystem.stalled.set("/work", new Promise<void>(() => undefined));
        await vi.advanceTimersByTimeAsync(9_999);
        const kept: Completion = await fixture.completeAsync("cat r");
        const readsWhileKept: number = fixture.fileSystem.listed.length;
        await vi.advanceTimersByTimeAsync(1);
        const again: Promise<Completion> = fixture.completeAsync("cat r");
        await vi.advanceTimersByTimeAsync(1_000);

        assert.deepEqual([await late, waiting, kept, await again], [new Completion(4, [], true), new Completion(5, [], true), whole, new Completion(4, [], true)]);
        assert.deepEqual([readsWhileKept, fixture.fileSystem.listed], [1, ["/work", "/work"]]);
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("starts no read after the list's deadline, so a walk up to a file that never answers reads it once", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture();
        fixture.fileSystem.stalled.set("/a/b/c/package.json", new Promise<void>(() => undefined));
        fixture.fileSystem.files.set("/package.json", "{\"scripts\":{\"build\":\"\"}}");

        const completion: Promise<Completion> = fixture.completeAsync("npm run b", "/a/b/c");
        await vi.advanceTimersByTimeAsync(1_000);
        assert.deepEqual(await completion, new Completion(8, [], true));
        assert.deepEqual(fixture.fileSystem.listed, ["/a/b/c/package.json"]);
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("lists for each of a terminal's requests while another of its lists goes on", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/run.sh", String.empty);
      fixture.fileSystem.files.set("/work/read.me", String.empty);

      const choices: readonly (readonly Choice[])[] = await Promise.all([fixture.choicesAsync("cat ru"), fixture.choicesAsync("cat re")]);
      assert.deepEqual(choices, [[new Choice("run.sh", "run.sh", "File")], [new Choice("read.me", "read.me", "File")]]);
    });

    it("gives at most 500 choices, and none whose text is longer than a path", async () => {
      const fixture: SourceFixture = new SourceFixture();
      for (let index: number = 0; index < 501; index++)
        fixture.fileSystem.files.set(`/many/f${String(index).padStart(3, "0")}`, String.empty);
      fixture.fileSystem.files.set(`/long/${"x".repeat(4_096)}`, String.empty);
      fixture.fileSystem.files.set("/long/y", String.empty);

      const choices: readonly Choice[] = await fixture.choicesAsync("cat ", "/many");
      assert.deepEqual([choices.length, choices[0]?.text, choices[499]?.text], [500, "f000", "f499"]);
      assert.deepEqual(await fixture.choicesAsync("cat /long/"), [new Choice("/long/y", "y", "File")]);
    });
  });

  describe("for the options the shell's own completers give", () => {
    it("knows a word after the command's name, past a pipe or a semicolon, from the command's name itself", () => {
      const source: CompletionSource = new SourceFixture().source;

      assert.deepEqual([String.empty, "gi", "git ", "git -", "ls | gr", "ls | grep -", "a; b -"]
        .map(t => source.followsCommand(ShellFixture.ofKind(TerminalShellKind.Bash), t, t.length)),
        [false, false, true, true, false, true, true]);
      assert.equal(source.followsCommand(ShellFixture.ofKind(TerminalShellKind.PowerShell), "Get-ChildItem -R", 16), true);
    });

    it("adds the options that start with the cursor's word among the choices, sorted, without repeats, PowerShell's ignoring case", () => {
      const source: CompletionSource = new SourceFixture().source;
      const files: TerminalCompletion = new TerminalCompletion(14, [new TerminalCompletionItem("-readme.md", "-readme.md", TerminalCompletionKind.File)]);
      const bash: TerminalCompletion = source.addOptions(new TerminalCompletion(3, []), ShellFixture.ofKind(TerminalShellKind.Bash), "ls --a", 6,
        ["--all", "--All", "--author", "--all", "-x", " ", "--a\u0015ll", "--a\u009bll"]);
      const powerShell: TerminalCompletion = source.addOptions(files, ShellFixture.ofKind(TerminalShellKind.PowerShell), "Get-ChildItem -R", 16,
        ["-Recurse", "-ReadOnly", "-Path", "-readme.md"]);

      assert.deepEqual(bash, new TerminalCompletion(3, [new TerminalCompletionItem("--all", "--all", TerminalCompletionKind.Option),
        new TerminalCompletionItem("--author", "--author", TerminalCompletionKind.Option)]));
      assert.deepEqual(powerShell.items, [new TerminalCompletionItem("-readme.md", "-readme.md", TerminalCompletionKind.File),
        new TerminalCompletionItem("-ReadOnly", "-ReadOnly", TerminalCompletionKind.Option), new TerminalCompletionItem("-Recurse", "-Recurse", TerminalCompletionKind.Option)]);
    });

    it("still says that a list was cut short once the options are in", () => {
      const source: CompletionSource = new SourceFixture().source;

      const listed: TerminalCompletion = source.addOptions(new TerminalCompletion(3, [], false, true), ShellFixture.ofKind(TerminalShellKind.Bash), "ls -", 4, ["--all"]);

      assert.deepEqual([listed.items.length, listed.isCutShort], [1, true]);
    });

    it("keeps the list at 500 choices with the options in, and the list as it was when no option fits", () => {
      const source: CompletionSource = new SourceFixture().source;
      const files: TerminalCompletion = new TerminalCompletion(3, Array.from({ length: 500 },
        (_, index) => new TerminalCompletionItem(`-f${String(index).padStart(3, "0")}`, `-f${String(index).padStart(3, "0")}`, TerminalCompletionKind.File)));

      const full: TerminalCompletion = source.addOptions(files, ShellFixture.ofKind(TerminalShellKind.Bash), "ls -", 4, ["--all"]);

      assert.deepEqual([full.items.length, full.items[0]?.label, full.items[499]?.label], [500, "--all", "-f498"]);
      assert.equal(source.addOptions(files, ShellFixture.ofKind(TerminalShellKind.Bash), "ls -", 4, ["+x"]), files);
    });
  });

  describe("for typed command names", () => {
    it("gives the names that are no reported name or program on PATH, in the order asked, for bash and zsh, so a builtin is known only once reported", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", String.empty);
      fixture.fileSystem.folders.add("/usr/bin/tools");
      const environment: Readonly<Record<string, string>> = { PATH: "/usr/bin" };

      assert.deepEqual(await fixture.missingAsync(["gti", "git", "cd", "ll", "tools", "Git"], ["ll", "cd"], environment), ["gti", "tools", "Git"]);
      assert.deepEqual(await fixture.missingAsync(["gti", "setopt"], ["ll"], environment, TerminalShellKind.Zsh), ["gti", "setopt"]);
    });

    it("never gives a path, a name from the home folder, a hidden name or a name starting with _, as the scripts leave such functions out", async () => {
      const fixture: SourceFixture = new SourceFixture();

      assert.deepEqual(await fixture.missingAsync(["./run.sh", "bin/run", "/opt/run", "~/run", "~", ".hidden", "_git", "run"]), ["run"]);
    });

    it("never gives a file name whose last suffix has a zsh suffix alias", async () => {
      const fixture: SourceFixture = new SourceFixture();

      assert.deepEqual(await fixture.missingAsync(["notes.txt", "a.tar.gz", "a.gz.tar", "txt", "notes.md"], ["*.txt", "*.gz"], {}, TerminalShellKind.Zsh),
        ["a.gz.tar", "txt", "notes.md"]);
    });

    it("with autocd, never gives the name of a folder in the shell's working folder, and reads no folder without it", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.folders.add("/work/src");
      fixture.fileSystem.files.set("/work/notes", String.empty);
      fixture.fileSystem.folders.add("/other/docs");

      assert.deepEqual(await fixture.missingAsync(["src", "notes", "docs"], ["*/"], {}, TerminalShellKind.Zsh), ["notes", "docs"]);
      assert.deepEqual(await fixture.missingAsync(["src", "docs"], ["*/"], {}, TerminalShellKind.Bash, "s2", 1, fixture.shellOf("s2"), "/other"), ["src"]);
      fixture.fileSystem.listed.length = 0;
      assert.deepEqual(await fixture.missingAsync(["src"], [], {}, TerminalShellKind.Zsh, "s3"), ["src"]);
      assert.deepEqual(fixture.fileSystem.listed, []);
    });

    it("with autocd on Windows, never gives the name of a link in the working folder, and doesn't open its target", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.refusesTargets = true;
      fixture.fileSystem.links.set("C:\\Work\\Current", true);

      assert.deepEqual(await fixture.missingAsync(["current", "lib"], ["*/"], {}, TerminalShellKind.Bash, "s1", 1, fixture.shellOf("s1"), "/c/Work"), ["lib"]);
    });

    it("on Windows, never gives the name of a link in a PATH folder, and doesn't open its target", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.refusesTargets = true;
      fixture.fileSystem.links.set("C:\\tools\\rg.exe", false);

      assert.deepEqual(await fixture.missingAsync(["rg", "gti"], [], { PATH: "C:\\tools" }), ["gti"]);
    });

    it("with autocd, reads Git Bash's working folder as the Windows folder it names, in any case", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.folders.add("C:\\Work\\Src");

      assert.deepEqual(await fixture.missingAsync(["src", "lib"], ["*/"], {}, TerminalShellKind.Bash, "s1", 1, fixture.shellOf("s1"), "/c/Work"), ["lib"]);
    });

    it("with autocd, reads Git Bash's /tmp as its TEMP folder, and no folder for a path outside a drive", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.folders.add("C:\\Temp\\src");
      const environment: Readonly<Record<string, string>> = { TEMP: "C:\\Temp" };

      assert.deepEqual(await fixture.missingAsync(["src", "lib"], ["*/"], environment, TerminalShellKind.Bash, "s1", 1, fixture.shellOf("s1"), "/tmp"), ["lib"]);
      fixture.fileSystem.listed.length = 0;
      assert.deepEqual(await fixture.missingAsync(["src"], ["*/"], environment, TerminalShellKind.Bash, "s2", 1, fixture.shellOf("s2"), "/usr/src"), ["src"]);
      assert.deepEqual(fixture.fileSystem.listed, []);
    });

    it("with autocd, gives none once the working folder doesn't answer by the deadline", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture();
        const stalled: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        fixture.fileSystem.stalled.set("/work", stalled.promise);

        const missing: Promise<readonly string[]> = fixture.missingAsync(["gti"], ["*/"], {}, TerminalShellKind.Zsh);
        await vi.advanceTimersByTimeAsync(1_000);
        assert.deepEqual(await missing, []);
        stalled.resolve();
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("lists PATH's programs once for a shell's prompt, each terminal keeping its own, and again at the next prompt, after a restart or for another PATH", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.folders.add("/opt/bin");
      const environment: Readonly<Record<string, string>> = { PATH: "/usr/bin" };
      const bash: TerminalShellKind = TerminalShellKind.Bash;
      assert.deepEqual([await fixture.missingAsync(["gti"], [], environment), await fixture.missingAsync(["gti"], [], environment, bash, "s2")], [["gti"], ["gti"]]);

      fixture.fileSystem.files.set("/usr/bin/gti", String.empty);
      fixture.fileSystem.files.set("/opt/bin/gti", String.empty);

      assert.deepEqual([await fixture.missingAsync(["gti"], [], environment), await fixture.missingAsync(["gti"], [], environment, bash, "s2")], [["gti"], ["gti"]]);
      assert.deepEqual(await fixture.missingAsync(["gti"], [], environment, bash, "s1", 1, new CommandTracker(() => String.empty)), []);
      assert.deepEqual(await fixture.missingAsync(["gti"], [], environment, bash, "s1", 2), []);
      fixture.fileSystem.files.delete("/usr/bin/gti");
      assert.deepEqual(await fixture.missingAsync(["gti"], [], { PATH: "/opt/bin" }, bash, "s2"), []);
      assert.deepEqual(await fixture.missingAsync(["gti"], [], environment, bash, "s2"), ["gti"]);
    });

    it("gives none for a shell that reported no names, PowerShell and any other shell", async () => {
      const fixture: SourceFixture = new SourceFixture();

      assert.deepEqual(await fixture.missingAsync(["gti"], null), []);
      for (const kind of [TerminalShellKind.PowerShell, TerminalShellKind.CommandPrompt, TerminalShellKind.Other])
        assert.deepEqual(await fixture.missingAsync(["gti"], [], {}, kind), []);
    });

    it("finds a fish command missing from the functions, abbreviations and builtins fish reported and from PATH", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", String.empty);

      assert.deepEqual(await fixture.missingAsync(["git", "ll", "gco", "gti"], ["ll", "gco"], { PATH: "/usr/bin" }, TerminalShellKind.Fish), ["gti"]);
    });

    it("asks a WSL distribution itself, and only about the names its shell didn't report, on that shell's PATH", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      const environment: Readonly<Record<string, string>> = { PATH: "/usr/bin:/mnt/c/Windows" };
      fixture.runner.answers.set("/bin/sh", "1\n");

      assert.deepEqual([
        await fixture.missingAsync(["ll", "git", "./x", "_helper", "gti"], ["ll"], environment, TerminalShellKind.Wsl),
        await fixture.missingAsync(["gti", "lib"], ["*/"], environment, TerminalShellKind.Wsl),
        await fixture.missingAsync(["ll"], ["ll"], environment, TerminalShellKind.Wsl)
      ], [["gti"], ["lib"], []]);
      assert.deepEqual(fixture.runner.runs.map(t => [t.args.slice(0, 5), t.args.slice(6), t.timeoutMilliseconds]), [
        [["-d", ShellFixture.ofKind(TerminalShellKind.Wsl).name, "--exec", "/bin/sh", "-c"], ["missing", "/usr/bin:/mnt/c/Windows", String.empty, "git", "gti"], 2_000],
        [["-d", ShellFixture.ofKind(TerminalShellKind.Wsl).name, "--exec", "/bin/sh", "-c"], ["missing", "/usr/bin:/mnt/c/Windows", "/work", "gti", "lib"], 2_000]
      ]);
    });

    it("gives none while a WSL distribution can't answer, says why once until it does, and hides no other error", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      const missingAsync = (): Promise<readonly string[]> => fixture.missingAsync(["gti"], [], {}, TerminalShellKind.Wsl);
      const failed: CommandNotStartedException = new CommandNotStartedException("wsl.exe", new Error("not found"));
      const found: (readonly string[])[] = [];
      for (const answer of [failed, failed, "0\n", failed]) {
        fixture.runner.answers.set("/bin/sh", answer);
        found.push(await missingAsync());
      }
      fixture.runner.answers.set("/bin/sh", new TypeError("a fault"));

      assert.deepEqual(found, [[], [], ["gti"], []]);
      assert.equal(fixture.log.callsOf("write").filter(t => String(t[0]).includes("The WSL distribution's lookup of the names a command line runs gave up")).length, 2);
      await assert.rejects(missingAsync(), TypeError);
    });

    it("gives none once a PATH folder doesn't answer by the deadline, nor for that terminal until its read ends", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture();
        const stalled: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        fixture.fileSystem.stalled.set("/share/bin", stalled.promise);
        fixture.fileSystem.files.set("/share/bin/gzip", String.empty);
        const environment: Readonly<Record<string, string>> = { PATH: "/share/bin:/usr/bin" };

        const first: Promise<readonly string[]> = fixture.missingAsync(["gzip", "gti"], [], environment);
        await vi.advanceTimersByTimeAsync(1_000);
        assert.deepEqual(await first, []);
        assert.deepEqual(await fixture.missingAsync(["gti"]), []);
        assert.deepEqual(await fixture.missingAsync(["gti"], [], {}, TerminalShellKind.Bash, "s2"), ["gti"]);
        stalled.resolve();
        await vi.advanceTimersByTimeAsync(0);
        assert.deepEqual(await fixture.missingAsync(["gzip", "gti"], [], environment), ["gti"]);
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("on Windows, finds a program by PATHEXT, a name typed in any case or with its extension, and for Git Bash a script without one", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.files.set("C:\\Tools\\Node.EXE", String.empty);
      fixture.fileSystem.files.set("C:\\Tools\\start", String.empty);
      const environment: Readonly<Record<string, string>> = { Path: "C:\\Tools", PathExt: ".EXE" };

      assert.deepEqual(await fixture.missingAsync(["node", "NODE.exe", "LL", "nodes", "start", "C:\\Tools\\nope"], ["ll"], environment), ["nodes"]);
      assert.deepEqual(await fixture.missingAsync(["start"], [], environment, TerminalShellKind.Zsh), ["start"]);
    });
  });

  describe("for names typed in PowerShell", () => {
    it("looks up the names it didn't report, as typed and with Get- in front, in the shell's program with its PATH, PATHEXT and PSModulePath", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.runner.answers.set(PWSH, "\uFEFF0\r\n3\r\n");
      const environment: Readonly<Record<string, string>> = { PATH: "/usr/bin", PSModulePath: "/opt/modules", HOME: "/home/a",
        PSExecutionPolicyPreference: "RemoteSigned" };

      assert.deepEqual(await fixture.powerShellMissingAsync(["gti", "LL", "Process", "process", "nope", "gti"], new Set(["ll", "Get-Mine"]), environment),
        ["gti", "nope"]);
      assert.deepEqual(fixture.lookups.map(t => t.split("\n")[1]), ["$names = @('gti', 'Process', 'process', 'nope')"]);
      assert.deepEqual(fixture.runner.environments, [{ PATH: "/usr/bin", PSModulePath: "/opt/modules" }]);
      assert.deepEqual(fixture.runner.runs.map(t => [t.args.slice(0, -1), t.timeoutMilliseconds]),
        [[["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand"], 10_000]]);
      assert.deepEqual(fixture.runner.endings, [60_000]);
    });

    it("never asks about a path, a name a quote could end, a session function Get- names, nor anything for a shell that reported no names", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.runner.answers.set(PWSH, String.empty);

      assert.deepEqual(await fixture.powerShellMissingAsync(["./run.ps1", "~/x", ".hidden", "it's", "mine"], new Set(["Get-Mine"])), []);
      assert.deepEqual(await fixture.powerShellMissingAsync(["gti"], null), []);
      assert.deepEqual(fixture.lookups, []);
    });

    it("keeps each shell's answers until it reports other names or another PATH or PSModulePath, and asks only about new names", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.runner.answers.set(PWSH, "0\n");
      const names: ReadonlySet<string> = new Set(["ll"]);
      const first: readonly string[] = await fixture.powerShellMissingAsync(["gti"], names, { PATH: "/usr/bin" });
      fixture.runner.answers.set(PWSH, String.empty);

      const kept: readonly string[] = await fixture.powerShellMissingAsync(["gti", "ls"], names, { PATH: "/usr/bin" });
      const renamed: readonly string[] = await fixture.powerShellMissingAsync(["gti"], new Set(["ll"]), { PATH: "/usr/bin" });
      fixture.runner.answers.set(PWSH, "0\n");
      const other: readonly string[] = await fixture.powerShellMissingAsync(["gti"], names, { PATH: "/usr/bin" }, fixture.shellOf("s2"));
      const repathed: readonly string[] = await fixture.powerShellMissingAsync(["gti"], names, { PATH: "/usr/bin", PSModulePath: "/opt/m" });

      assert.deepEqual([first, kept, renamed, other, repathed], [["gti"], ["gti"], [], ["gti"], ["gti"]]);
      assert.deepEqual(fixture.lookups.map(t => t.split("\n")[1]),
        ["$names = @('gti')", "$names = @('ls')", "$names = @('gti')", "$names = @('gti')", "$names = @('gti')"]);
    });

    it("finds none missing once a lookup fails or runs past its time, logs why once until a lookup of that shell succeeds, and looks up again next time, but passes on a fault of its own", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.runner.answers.set(PWSH, new CommandTimedOutException("pwsh", 10_000));
      const names: ReadonlySet<string> = new Set(["ll"]);
      const failed: readonly string[] = await fixture.powerShellMissingAsync(["gti", "gzp"], names);
      fixture.runner.answers.set(PWSH, new CommandExitedException("pwsh", new ProcessExit(1, null), "Get-Command : broken\r\n"));
      const again: readonly string[] = await fixture.powerShellMissingAsync(["gti"], names);
      fixture.runner.answers.set(PWSH, "0\n");
      const succeeded: readonly string[] = await fixture.powerShellMissingAsync(["gti"], names);
      fixture.runner.answers.set(PWSH, new CommandExitedException("pwsh", new ProcessExit(1, null), "Get-Command : broken\r\n"));
      const after: readonly string[] = await fixture.powerShellMissingAsync(["gzp"], names);

      assert.deepEqual([failed, again, succeeded, after], [[], [], ["gti"], []]);
      assert.deepEqual(fixture.log.callsOf("write").map(t => t[0]), [
        "PowerShell's lookup of 2 names a command line runs gave up, so they count as found, as later ones do until one succeeds: pwsh did not end within 10 seconds.",
        "PowerShell's lookup of 1 name a command line runs gave up, so they count as found, as later ones do until one succeeds: pwsh exited with 1: Get-Command : broken"
      ]);
      fixture.runner.answers.set(PWSH, new TypeError("broken"));
      await assert.rejects(fixture.powerShellMissingAsync(["ls"], names), TypeError);
    });

    it("starts no other lookup for a shell whose lookup ran past its time until that one ends, finding none missing meanwhile, but does for another shell", async () => {
      const fixture: SourceFixture = new SourceFixture();
      const ending: PromiseWithResolvers<void> = Promise.withResolvers<void>();
      fixture.runner.ended = ending.promise;
      fixture.runner.answers.set(PWSH, new CommandTimedOutException("pwsh", 10_000));
      const names: ReadonlySet<string> = new Set(["ll"]);
      const late: readonly string[] = await fixture.powerShellMissingAsync(["gti"], names);
      fixture.runner.answers.set(PWSH, "0\n");
      const meanwhile: readonly string[] = await fixture.powerShellMissingAsync(["gti", "gzp"], names);
      const other: readonly string[] = await fixture.powerShellMissingAsync(["gti"], names, {}, fixture.shellOf("s2"));
      ending.resolve();
      await ending.promise;
      const after: readonly string[] = await fixture.powerShellMissingAsync(["gti"], names);

      assert.deepEqual([late, meanwhile, other, after], [[], [], ["gti"], ["gti"]]);
      assert.deepEqual(fixture.lookups.map(t => t.split("\n")[1]), ["$names = @('gti')", "$names = @('gti')", "$names = @('gti')"]);
      assert.deepEqual(fixture.log.callsOf("write").map(t => t[0]), [
        "PowerShell's lookup of 1 name a command line runs gave up, so they count as found, as later ones do until one succeeds: pwsh did not end within 10 seconds."
      ]);
    });

    it("starts no second lookup for a shell while its first runs, finding none missing meanwhile, even once the first answered, until the first ended", async () => {
      const fixture: SourceFixture = new SourceFixture();
      const answer: PromiseWithResolvers<string> = Promise.withResolvers<string>();
      const ending: PromiseWithResolvers<void> = Promise.withResolvers<void>();
      fixture.runner.ended = ending.promise;
      fixture.runner.answers.set(PWSH, answer.promise);
      const names: ReadonlySet<string> = new Set(["ll"]);

      const first: Promise<readonly string[]> = fixture.powerShellMissingAsync(["gti"], names);
      const second: Promise<readonly string[]> = fixture.powerShellMissingAsync(["gti", "gzp"], names);
      answer.resolve("0\n");
      const inFlight: readonly (readonly string[])[] = await Promise.all([first, second]);
      const beforeEnd: readonly string[] = await fixture.powerShellMissingAsync(["gzp"], names);
      ending.resolve();
      await ending.promise;
      fixture.runner.answers.set(PWSH, "0\n");
      const after: readonly string[] = await fixture.powerShellMissingAsync(["gzp"], names);

      assert.deepEqual([inFlight, beforeEnd, after], [[["gti"], []], [], ["gzp"]]);
      assert.deepEqual(fixture.lookups.map(t => t.split("\n")[1]), ["$names = @('gti')", "$names = @('gzp')"]);
    });

    it("finds none missing for a shell without its names, running nothing, and logs which of a reset PATH or PSModulePath, a list too long to send or no list yet, once until that changes", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.runner.answers.set(PWSH, "0\n");
      fixture.shellOf("path").isPathReset = true;
      fixture.shellOf("modules").isModulePathReset = true;
      fixture.shellOf("long").apply(new ShellMark(MarkKind.Property, "Names", 0));

      const skipped: readonly (readonly string[])[] = [await fixture.powerShellMissingAsync(["gti"], null), await fixture.powerShellMissingAsync(["gzp"], null),
        await fixture.powerShellMissingAsync(["gti"], null, {}, fixture.shellOf("path")),
        await fixture.powerShellMissingAsync(["gti"], null, {}, fixture.shellOf("modules")),
        await fixture.powerShellMissingAsync(["gti"], null, {}, fixture.shellOf("long"))];
      const looked: readonly string[] = await fixture.powerShellMissingAsync(["gti"], new Set(["ll"]));
      const unreportedAgain: readonly string[] = await fixture.powerShellMissingAsync(["gti"], null);

      assert.deepEqual([skipped, looked, unreportedAgain, fixture.lookups.length], [[[], [], [], [], []], ["gti"], [], 1]);
      assert.deepEqual(fixture.log.callsOf("write").map(t => t[0]), [
        "the shell has sent no list of its names yet", "the session's PATH was reset", "the session's PSModulePath was reset",
        "the shell's last list of its names was too long to send", "the shell has sent no list of its names yet"
      ]
        .map(t => `PowerShell's lookup of the names a command line runs is skipped, since ${t}, so every name counts as found.`));
    });

    it("on Windows, reads the variables whatever their case", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.runner.answers.set(PWSH, String.empty);

      await fixture.powerShellMissingAsync(["gti"], new Set(), { Path: "C:\\Windows", PathExt: ".EXE", PsModulePath: "C:\\Modules" });

      assert.deepEqual(fixture.runner.environments, [{ PATH: "C:\\Windows", PATHEXT: ".EXE", PSModulePath: "C:\\Modules" }]);
    });

    it("on Windows, gives the lookup each PSModulePath folder written with a short 8.3 name in its long form, and one it can't read as it is", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.runner.answers.set(PWSH, String.empty);
      fixture.fileSystem.realPaths.set("C:\\Users\\RUNNER~1\\Modules", "C:\\Users\\runneradmin\\Modules");
      fixture.fileSystem.realPaths.set("C:\\Program Files\\PowerShell\\Modules", "D:\\Elsewhere");

      await fixture.powerShellMissingAsync(["gti"], new Set(),
        { PSModulePath: "C:\\Users\\RUNNER~1\\Modules;C:\\Program Files\\PowerShell\\Modules;C:\\GONE~1\\Modules;" });

      assert.deepEqual(fixture.runner.environments,
        [{ PSModulePath: "C:\\Users\\runneradmin\\Modules;C:\\Program Files\\PowerShell\\Modules;C:\\GONE~1\\Modules;" }]);
    });

    it("on Windows, gives the lookup a PSModulePath folder as written when reading its real path fails with a system error, as on a RAM disk", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.runner.answers.set(PWSH, "0\r\n");
      fixture.fileSystem.realPathFailures.set("R:\\MODULE~1", new CodedError("EISDIR: illegal operation on a directory", "EISDIR"));
      fixture.fileSystem.realPaths.set("C:\\Users\\RUNNER~1\\Modules", "C:\\Users\\runneradmin\\Modules");

      const missing: readonly string[] = await fixture.powerShellMissingAsync(["gti"], new Set(), { PSModulePath: "R:\\MODULE~1;C:\\Users\\RUNNER~1\\Modules" });

      assert.deepEqual([missing, fixture.runner.environments], [["gti"], [{ PSModulePath: "R:\\MODULE~1;C:\\Users\\runneradmin\\Modules" }]]);
    });

    it("on Windows, gives the lookup a PSModulePath folder as written when its real path doesn't come by the read's deadline", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
        fixture.runner.answers.set(PWSH, String.empty);
        const stalled: PromiseWithResolvers<void> = Promise.withResolvers<void>();
        fixture.fileSystem.realPaths.set("N:\\SHARE~1\\Modules", "N:\\Shared Modules\\Modules");
        fixture.fileSystem.stalled.set("N:\\SHARE~1\\Modules", stalled.promise);

        const missing: Promise<readonly string[]> = fixture.powerShellMissingAsync(["gti"], new Set(), { PSModulePath: "N:\\SHARE~1\\Modules" });
        await vi.advanceTimersByTimeAsync(999);
        const ranEarly: boolean = fixture.runner.runs.length > 0;
        await vi.advanceTimersByTimeAsync(1);

        assert.deepEqual([ranEarly, await missing, fixture.runner.environments], [false, [], [{ PSModulePath: "N:\\SHARE~1\\Modules" }]]);
        stalled.resolve();
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("leaves a PSModulePath folder with a ~ in its name as it is off Windows", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.runner.answers.set(PWSH, String.empty);
      fixture.fileSystem.realPaths.set("/opt/a~1", "/opt/long");

      await fixture.powerShellMissingAsync(["gti"], new Set(), { PSModulePath: "/opt/a~1" });

      assert.deepEqual(fixture.runner.environments, [{ PSModulePath: "/opt/a~1" }]);
    });

    it("reads the lookup's answer as the indexes of the names it asked about, so a name outside the console's code page comes back", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.runner.answers.set(PWSH, "1\r\nünïcode\r\n7\r\n");

      assert.deepEqual(await fixture.powerShellMissingAsync(["gti", "ünïcode", "ls"], new Set()), ["ünïcode"]);
      assert.deepEqual(fixture.lookups.map(t => t.split("\n")[1]), ["$names = @('gti', 'ünïcode', 'ls')"]);
    });

    it("asks for each name only as a wildcard, one that matches it alone as a command, and one for a program or script with or without an extension", () => {
      const script: string = Resources.formatPowerShellLookupScript(["gti"]);

      assert.deepEqual(script.split("\n").filter(t => t.includes("Get-Command") || t.startsWith("$patterns =") || t.startsWith("$files =")), [
        "$patterns = foreach ($candidate in $candidates) { '[' + $candidate.Substring(0, 1) + ']' + $candidate.Substring(1) }",
        "$files = foreach ($candidate in $candidates) { \"$candidate*\" }",
        "foreach ($command in @(Get-Command -Name $patterns) + @(Get-Command -Name $files -CommandType Application, ExternalScript)) {"
      ]);
    });

    it("has a lookup that answers past its time stay 15 seconds before it exits, so PowerShell writes its scan to its module analysis cache, and one in time exit at once", () => {
      const script: string = Resources.formatPowerShellLookupScript(["gti"]);

      assert.deepEqual(script.split("\n").slice(-5), [
        "if (((Get-Date) - [Diagnostics.Process]::GetCurrentProcess().StartTime).TotalMilliseconds -ge 10000) {",
        "  Start-Sleep -Milliseconds 15000",
        "}",
        "exit 0",
        String.empty
      ]);
    });
  });

  describe("for git", () => {
    const environment: Readonly<Record<string, string>> = { PATH: "/usr/bin" };

    it("lists the local and remote branches, without the remotes' HEAD, after checkout, switch, merge, rebase and cherry-pick", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", String.empty);
      fixture.runner.answers.set("/usr/bin/git",
        "refs/heads/main\nrefs/heads/feature/x\nrefs/remotes/origin/HEAD\nrefs/remotes/origin/main\nrefs/stash\n");

      for (const command of ["checkout", "switch", "merge", "rebase", "cherry-pick"])
        assert.deepEqual(await fixture.choicesAsync(`git ${command} `, "/work", environment), [
          new Choice("feature/x", "feature/x", "Branch"),
          new Choice("main", "main", "Branch"),
          new Choice("origin/main", "origin/main", "Branch")
        ]);
      assert.deepEqual(fixture.runner.runs[0], new RecordedRun("/usr/bin/git", ["-C", "/work", "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"], 2_000));
      assert.deepEqual(await fixture.choicesAsync("git switch ma", "/work", environment), [new Choice("main", "main", "Branch")]);
    });

    it("lists paths after other commands and after a branch, and no branches where git isn't on PATH or fails", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/main.c", String.empty);

      assert.deepEqual(await fixture.choicesAsync("git checkout ma", "/work", environment), []);
      assert.equal(fixture.runner.runs.length, 0);
      fixture.fileSystem.files.set("/usr/bin/git", String.empty);
      assert.deepEqual(await fixture.choicesAsync("git checkout ma", "/work", environment), []);
      assert.equal(fixture.runner.runs.length, 1);
      fixture.runner.answers.set("/usr/bin/git", "refs/heads/main\n");
      assert.deepEqual(await fixture.choicesAsync("git add ma", "/work", environment), [new Choice("main.c", "main.c", "File")]);
      assert.deepEqual(await fixture.choicesAsync("git checkout main ma", "/work", environment), [new Choice("main.c", "main.c", "File")]);
    });

    it("says the list was cut short when git takes too long, and not when git fails", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", String.empty);
      fixture.runner.answers.set("/usr/bin/git", new CommandTimedOutException("git", 2_000));
      const late: Completion = await fixture.completeAsync("git checkout ma", "/work", environment);
      fixture.runner.answers.set("/usr/bin/git", new CommandExitedException("git", new ProcessExit(128, null)));
      const failed: Completion = await fixture.completeAsync("git checkout ma", "/work", environment);

      assert.deepEqual([late, failed], [new Completion(13, [], true), new Completion(13, [])]);
    });

    it("passes on a failure that isn't git's", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", String.empty);
      fixture.runner.answers.set("/usr/bin/git", new RangeError("broken"));

      await assert.rejects(fixture.choicesAsync("git checkout ", "/work", environment), RangeError);
      await assert.rejects(fixture.choicesAsync("git push ", "/work", environment), RangeError);
    });

    it("lists the branches first, then paths, after diff, log, reset and show, also past their options, and only paths past a branch", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", "");
      fixture.fileSystem.files.set("/work/main.c", "");
      fixture.runner.answers.set("/usr/bin/git", "refs/heads/main\nrefs/remotes/origin/main\n");

      for (const command of ["diff", "log", "reset", "show"])
        assert.deepEqual(await fixture.choicesAsync(`git ${command} ma`, "/work", environment), [new Choice("main", "main", "Branch"), new Choice("main.c", "main.c", "File")]);
      assert.deepEqual((await fixture.choicesAsync("git diff --cached ", "/work", environment)).map(t => t.label), ["main", "origin/main", "main.c"]);
      assert.deepEqual(await fixture.choicesAsync("git diff main ma", "/work", environment), [new Choice("main.c", "main.c", "File")]);
    });

    it("lists only the local branches after branch -d, -D, --delete, -m, -M and --move, and paths after branch alone or past a branch", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", "");
      fixture.fileSystem.files.set("/work/notes.md", "");
      fixture.runner.answers.set("/usr/bin/git", "refs/heads/main\nrefs/heads/old\n");

      for (const option of ["-d", "-D", "--delete", "-m", "-M", "--move"])
        assert.deepEqual(await fixture.choicesAsync(`git branch ${option} `, "/work", environment), [new Choice("main", "main", "Branch"), new Choice("old", "old", "Branch")]);
      assert.deepEqual(fixture.runner.runs[0], new RecordedRun("/usr/bin/git", ["-C", "/work", "for-each-ref", "--format=%(refname)", "refs/heads"], 2_000));
      assert.deepEqual(await fixture.choicesAsync("git branch ", "/work", environment), [new Choice("notes.md", "notes.md", "File")]);
      assert.deepEqual(await fixture.choicesAsync("git branch -d old ", "/work", environment), [new Choice("notes.md", "notes.md", "File")]);
    });

    it("lists the branches after restore's --source or -s, and paths after restore's other words", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", "");
      fixture.fileSystem.files.set("/work/notes.md", "");
      fixture.runner.answers.set("/usr/bin/git", "refs/heads/main\n");

      assert.deepEqual(await fixture.choicesAsync("git restore --source ", "/work", environment), [new Choice("main", "main", "Branch")]);
      assert.deepEqual(await fixture.choicesAsync("git restore --staged -s ", "/work", environment), [new Choice("main", "main", "Branch")]);
      assert.deepEqual(await fixture.choicesAsync("git restore ", "/work", environment), [new Choice("notes.md", "notes.md", "File")]);
      assert.deepEqual(await fixture.choicesAsync("git restore --source main ", "/work", environment), [new Choice("notes.md", "notes.md", "File")]);
    });

    it("lists the remotes after push, pull and fetch, also past their options, then push's local branches or the remote's own branches", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/git", "");
      fixture.fileSystem.files.set("/work/notes.md", "");
      fixture.runner.answersByLastArgument.set("remote", "origin\nupstream\n");
      fixture.runner.answersByLastArgument.set("refs/heads", "refs/heads/main\nrefs/heads/topic\n");
      fixture.runner.answersByLastArgument.set("refs/remotes/upstream/", "refs/remotes/upstream/HEAD\nrefs/remotes/upstream/main\nrefs/remotes/upstream/release/1\nrefs/remotes/other/main\n");

      for (const line of ["git push ", "git pull ", "git fetch ", "git push -u ", "git pull --rebase "])
        assert.deepEqual(await fixture.choicesAsync(line, "/work", environment), [new Choice("origin", "origin", "Remote"), new Choice("upstream", "upstream", "Remote")], line);
      assert.deepEqual(fixture.runner.runs[0], new RecordedRun("/usr/bin/git", ["-C", "/work", "remote"], 2_000));
      assert.deepEqual(await fixture.choicesAsync("git push --set-upstream origin t", "/work", environment), [new Choice("topic", "topic", "Branch")]);
      assert.deepEqual(await fixture.choicesAsync("git pull upstream ", "/work", environment), [new Choice("main", "main", "Branch"), new Choice("release/1", "release/1", "Branch")]);
      assert.deepEqual(fixture.runner.runs.at(-1), new RecordedRun("/usr/bin/git", ["-C", "/work", "for-each-ref", "--format=%(refname)", "refs/remotes/upstream/"], 2_000));
      assert.deepEqual(await fixture.choicesAsync("git push origin main ", "/work", environment), [new Choice("notes.md", "notes.md", "File")]);
    });

    it("lists no remotes where git isn't on PATH or fails", async () => {
      const fixture: SourceFixture = new SourceFixture();

      assert.deepEqual(await fixture.choicesAsync("git push ", "/work", environment), []);
      fixture.fileSystem.files.set("/usr/bin/git", "");
      assert.deepEqual(await fixture.choicesAsync("git push ", "/work", environment), []);
      assert.equal(fixture.runner.runs.length, 1);
    });
  });

  describe("for a tool's own words", () => {
    it("lists npm's, git's, dotnet's and docker's own commands first, each with its description, then paths", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/install.txt", String.empty);
      fixture.fileSystem.files.set("/work/status.md", String.empty);

      assert.deepEqual(await fixture.choicesAsync("npm i", "/work"),
        [new Choice("init", "init", "Command"), new Choice("install", "install", "Command"), new Choice("install.txt", "install.txt", "File")]);
      assert.deepEqual(await fixture.choicesAsync("git sta", "/work"),
        [new Choice("stash", "stash", "Command"), new Choice("status", "status", "Command"), new Choice("status.md", "status.md", "File")]);
      assert.deepEqual((await fixture.choicesAsync("dotnet b", "/work")).map(t => t.label), ["build"]);
      assert.deepEqual((await fixture.choicesAsync("docker r", "/work")).map(t => t.label), ["restart", "rm", "rmi", "run"]);
      const completion: TerminalCompletion = await fixture.source.completeAsync("s1", ShellFixture.ofKind(TerminalShellKind.Bash), "npm ci", 6, "/work", {}, null, null);
      assert.deepEqual(completion.items.map(t => [t.label, t.description]), [["ci", "Install exactly what package-lock.json locks"]]);
    });

    it("gives no tool words after a path or past the second word, nor for another command", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.folders.add("/work/install");

      assert.deepEqual(await fixture.choicesAsync("npm ./i", "/work"), [new Choice("./install/", "install/", "Folder")]);
      assert.deepEqual(await fixture.choicesAsync("npm install i", "/work"), [new Choice("install/", "install/", "Folder")]);
      assert.deepEqual(await fixture.choicesAsync("cat i", "/work"), [new Choice("install/", "install/", "Folder")]);
    });

    it("lists a link on Windows by its name, in PowerShell and Git Bash, with an open quote left open, and doesn't open its target", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.refusesTargets = true;
      fixture.fileSystem.links.set("C:\\work\\current", true);
      fixture.fileSystem.folders.add("C:\\work\\cuts");

      assert.deepEqual([await fixture.choicesAsync("cat cu", "C:\\work", {}, TerminalShellKind.PowerShell), await fixture.choicesAsync("cat cu", "/c/work"),
        await fixture.choicesAsync("cat 'cur", "/c/work")], [
        [new Choice("current", "current", "File"), new Choice("cuts\\", "cuts\\", "Folder")],
        [new Choice("current", "current", "File"), new Choice("cuts/", "cuts/", "Folder")],
        [new Choice("'current", "current", "File")]]);
    });

    it("lists a link to a folder as a folder on Linux and macOS", async () => {
      for (const platform of ["linux", "darwin"]) {
        const fixture: SourceFixture = new SourceFixture(platform);
        fixture.fileSystem.links.set("/work/current", true);
        fixture.fileSystem.links.set("/work/cut.txt", false);

        assert.deepEqual(await fixture.choicesAsync("cat 'cu", "/work"), [new Choice("'current/", "current/", "Folder"), new Choice("'cut.txt'", "cut.txt", "File")]);
      }
    });

    it("offers no scripts on Windows when the nearest package.json is a link, rather than those of the one above, and doesn't open it", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.refusesTargets = true;
      fixture.fileSystem.files.set("C:\\work\\package.json", JSON.stringify({ scripts: { build: "x" } }));
      fixture.fileSystem.links.set("C:\\work\\app\\package.json", false);

      assert.deepEqual([await fixture.choicesAsync("npm run ", "C:\\work\\app\\src", {}, TerminalShellKind.PowerShell),
        await fixture.choicesAsync("npm run ", "C:\\work", {}, TerminalShellKind.PowerShell)], [[], [new Choice("build", "build", "Script")]]);
    });

    it("opens no package.json or node_modules that became a link on Windows after a check that ended past the deadline", async () => {
      vi.useFakeTimers();
      try {
        const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
        fixture.fileSystem.refusesTargets = true;
        fixture.fileSystem.files.set("C:\\work\\package.json", JSON.stringify({ scripts: { build: "x" } }));
        fixture.fileSystem.files.set("C:\\work\\node_modules\\.bin\\tsc", String.empty);
        const completeAsync = async (line: string): Promise<Completion> => fixture.completeAsync(line, "C:\\work", {}, TerminalShellKind.PowerShell);
        const readAsync = async (line: string, link: string): Promise<readonly Completion[]> => {
          const stall: PromiseWithResolvers<void> = Promise.withResolvers<void>();
          fixture.fileSystem.stalledLinkChecks.set(link, stall.promise);
          const late: Promise<Completion> = completeAsync(line);
          await vi.advanceTimersByTimeAsync(1_000);
          stall.resolve();
          await vi.advanceTimersByTimeAsync(0);
          fixture.fileSystem.links.set(link, true);
          const kept: Completion = await completeAsync(line);
          await vi.advanceTimersByTimeAsync(10_000);
          return [await late, kept, await completeAsync(line)];
        };

        assert.deepEqual([await readAsync("npm run b", "C:\\work\\package.json"), await readAsync("npx t", "C:\\work\\node_modules")], [
          [new Completion(8, [], true), new Completion(8, [new Choice("build", "build", "Script")]), new Completion(8, [])],
          [new Completion(4, [], true), new Completion(4, [new Choice("tsc", "tsc", "Command")]), new Completion(4, [])]]);
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("passes over a node_modules or .bin that is a link on Windows, for the ones above", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.refusesTargets = true;
      fixture.fileSystem.files.set("C:\\work\\node_modules\\.bin\\tsc", String.empty);
      fixture.fileSystem.links.set("C:\\work\\app\\node_modules", true);
      fixture.fileSystem.links.set("C:\\work\\app\\src\\node_modules\\.bin", true);

      assert.deepEqual(await fixture.choicesAsync("npx t", "C:\\work\\app\\src", {}, TerminalShellKind.PowerShell), [new Choice("tsc", "tsc", "Command")]);
    });

    it("follows a WSL distribution's links on Windows as on Linux, in the list, for package.json and node_modules", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      const work: string = `\\\\wsl.localhost\\${ShellFixture.ofKind(TerminalShellKind.Wsl).name}\\work`;
      fixture.fileSystem.links.set(`${work}\\current`, true);
      fixture.fileSystem.links.set(`${work}\\cut.txt`, false);
      fixture.fileSystem.links.set(`${work}\\package.json`, false);
      fixture.fileSystem.files.set(`${work}\\package.json`, JSON.stringify({ scripts: { build: "x" } }));
      fixture.fileSystem.links.set(`${work}\\node_modules`, true);
      fixture.fileSystem.files.set(`${work}\\node_modules\\.bin\\tsc`, String.empty);

      assert.deepEqual([await fixture.choicesAsync("cat cu", "/work", {}, TerminalShellKind.Wsl), await fixture.choicesAsync("npm run ", "/work", {}, TerminalShellKind.Wsl),
        await fixture.choicesAsync("npx t", "/work", {}, TerminalShellKind.Wsl)], [
        [new Choice("current/", "current/", "Folder"), new Choice("cut.txt", "cut.txt", "File")], [new Choice("build", "build", "Script")],
        [new Choice("tsc", "tsc", "Command")]]);
    });

    it("reads a package.json and a node_modules that are links on Linux", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.links.set("/work/package.json", false);
      fixture.fileSystem.files.set("/work/package.json", JSON.stringify({ scripts: { build: "x" } }));
      fixture.fileSystem.links.set("/work/node_modules", true);
      fixture.fileSystem.files.set("/work/node_modules/.bin/tsc", String.empty);

      assert.deepEqual([(await fixture.choicesAsync("npm run ", "/work")).map(t => t.label), (await fixture.choicesAsync("npx t", "/work")).map(t => t.label)],
        [["build"], ["tsc"]]);
    });

    it("lists node's script files first, then the other paths", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/a.txt", String.empty);
      fixture.fileSystem.files.set("/work/b.MJS", String.empty);
      fixture.fileSystem.folders.add("/work/c");

      assert.deepEqual((await fixture.choicesAsync("node ", "/work")).map(t => t.label), ["b.MJS", "a.txt", "c/"]);
    });

    it("lists npx's programs from the nearest node_modules/.bin up from the working folder first, one per name on Windows, then paths", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/node_modules/.bin/tsc", String.empty);
      fixture.fileSystem.files.set("/work/app/node_modules/.bin/vitest", String.empty);
      fixture.fileSystem.files.set("/work/app/src/vite.config.ts", String.empty);
      fixture.fileSystem.folders.add("/work/app");
      fixture.fileSystem.folders.add("/work/node_modules");
      const windows: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      for (const name of ["vitest", "vitest.cmd", "vitest.ps1"])
        windows.fileSystem.files.set(`C:\\work\\node_modules\\.bin\\${name}`, String.empty);

      assert.deepEqual((await fixture.choicesAsync("npx v", "/work/app/src")).map(t => t.label), ["vitest", "vite.config.ts"]);
      assert.deepEqual((await fixture.choicesAsync("npx ", "/work")).map(t => t.label), ["tsc", "app/", "node_modules/"]);
      assert.deepEqual((await windows.choicesAsync("npx v", "C:\\work", {}, TerminalShellKind.PowerShell)).map(t => t.label), ["vitest"]);
      assert.deepEqual(await new SourceFixture().choicesAsync("npx ", "/"), []);
    });
  });

  describe("for npm run", () => {
    it("lists the scripts of the nearest package.json up from the working folder, and paths after npm's other commands", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/app/package.json", JSON.stringify({ scripts: { test: "vitest", build: "tsc" } }));
      fixture.fileSystem.files.set("/work/package.json", JSON.stringify({ scripts: { root: "x" } }));

      assert.deepEqual(await fixture.choicesAsync("npm run ", "/work/app/src"), [new Choice("build", "build", "Script"), new Choice("test", "test", "Script")]);
      assert.deepEqual(await fixture.choicesAsync("npm run-script t", "/work/app"), [new Choice("test", "test", "Script")]);
      fixture.fileSystem.files.set("/work/app/src/build.ts", String.empty);
      assert.deepEqual(await fixture.choicesAsync("npm install b", "/work/app/src"), [new Choice("build.ts", "build.ts", "File")]);
    });

    it("lists no script or file whose name holds a C0, DEL or C1 control character, which the terminal would type as a key", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/package.json", JSON.stringify({ scripts: { "t\u0001x": "x", "te\u001b": "x", "tes\u0085": "x", test: "vitest" } }));
      fixture.fileSystem.files.set("/work/t\u007fx.ts", String.empty);
      fixture.fileSystem.files.set("/work/tx.ts", String.empty);

      assert.deepEqual(await fixture.choicesAsync("npm run t", "/work"), [new Choice("test", "test", "Script")]);
      assert.deepEqual(await fixture.choicesAsync("ls t", "/work"), [new Choice("tx.ts", "tx.ts", "File")]);
    });

    it("lists none for a package.json that isn't JSON or has no scripts object, nor without one", async () => {
      const fixture: SourceFixture = new SourceFixture();

      assert.deepEqual(await fixture.choicesAsync("npm run ", "/work"), []);
      for (const text of ["{", "null", "[]", "{\"name\":\"a\"}", "{\"scripts\":null}", "{\"scripts\":[\"a\"]}", "{\"scripts\":\"a\"}"]) {
        fixture.fileSystem.files.set("/work/package.json", text);
        assert.deepEqual(await fixture.choicesAsync("npm run ", "/work"), [], text);
      }
    });

    it("passes on a failure to read package.json other than text that isn't JSON", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/package.json", "{}");
      const parse: MockInstance<typeof JSON.parse> = vi.spyOn(JSON, "parse").mockImplementation(() => {
        throw new RangeError("broken");
      });
      try {
        await assert.rejects(fixture.choicesAsync("npm run ", "/work"), RangeError);
      }
      finally {
        parse.mockRestore();
      }
    });

    it("lists the scripts after yarn run, pnpm run and run-script, and bun run, and first, before paths, after yarn, pnpm or bun alone", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/work/package.json", JSON.stringify({ scripts: { test: "vitest", build: "tsc" } }));
      fixture.fileSystem.files.set("/work/tsconfig.json", "");

      for (const line of ["yarn run ", "pnpm run ", "pnpm run-script ", "bun run "])
        assert.deepEqual(await fixture.choicesAsync(line, "/work"), [new Choice("build", "build", "Script"), new Choice("test", "test", "Script")], line);
      for (const command of ["yarn", "pnpm", "bun"])
        assert.deepEqual(await fixture.choicesAsync(`${command} t`, "/work"), [new Choice("test", "test", "Script"), new Choice("tsconfig.json", "tsconfig.json", "File")], command);
      assert.deepEqual(await fixture.choicesAsync("yarn run test t", "/work"), [new Choice("tsconfig.json", "tsconfig.json", "File")]);
      assert.deepEqual(await fixture.choicesAsync("yarn add t", "/work"), [new Choice("tsconfig.json", "tsconfig.json", "File")]);
    });
  });

  describe("for docker", () => {
    const environment: Readonly<Record<string, string>> = { PATH: "/usr/bin" };

    it("lists the running containers after exec, kill, stop, pause, attach and top, also past their options, and paths past a container", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/docker", "");
      fixture.fileSystem.files.set("/work/web.txt", "");
      fixture.runner.answers.set("/usr/bin/docker", "web\nworker\n");

      for (const command of ["exec", "kill", "stop", "pause", "attach", "top"])
        assert.deepEqual(await fixture.choicesAsync(`docker ${command} w`, "/work", environment),
          [new Choice("web", "web", "Container"), new Choice("worker", "worker", "Container")], command);
      assert.deepEqual(fixture.runner.runs[0], new RecordedRun("/usr/bin/docker", ["ps", "--format", "{{.Names}}"], 2_000));
      assert.deepEqual((await fixture.choicesAsync("docker exec -it ", "/work", environment)).map(t => t.label), ["web", "worker"]);
      assert.deepEqual(await fixture.choicesAsync("docker exec web w", "/work", environment), [new Choice("web.txt", "web.txt", "File")]);
    });

    it("lists every container, stopped ones too, after start, restart, rm, logs, inspect, port and unpause", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/docker", "");
      fixture.runner.answers.set("/usr/bin/docker", "old\n");

      for (const command of ["start", "restart", "rm", "logs", "inspect", "port", "unpause"])
        assert.deepEqual(await fixture.choicesAsync(`docker ${command} `, "/work", environment), [new Choice("old", "old", "Container")], command);
      assert.deepEqual(fixture.runner.runs[0], new RecordedRun("/usr/bin/docker", ["ps", "--format", "{{.Names}}", "--all"], 2_000));
    });

    it("lists the images as repository:tag after rmi, run and history, without untagged ones, and none after another command", async () => {
      const fixture: SourceFixture = new SourceFixture();
      fixture.fileSystem.files.set("/usr/bin/docker", "");
      fixture.runner.answers.set("/usr/bin/docker", "node:22\n<none>:<none>\nredis:<none>\nnginx:latest\n");

      for (const command of ["rmi", "run", "history"])
        assert.deepEqual(await fixture.choicesAsync(`docker ${command} n`, "/work", environment),
          [new Choice("nginx:latest", "nginx:latest", "Image"), new Choice("node:22", "node:22", "Image")], command);
      assert.deepEqual(fixture.runner.runs[0], new RecordedRun("/usr/bin/docker", ["images", "--format", "{{.Repository}}:{{.Tag}}"], 2_000));
      const runs: number = fixture.runner.runs.length;
      assert.deepEqual([await fixture.choicesAsync("docker build n", "/work", environment), fixture.runner.runs.length], [[], runs]);
    });

    it("lists none where docker isn't on PATH or its daemon doesn't answer, finds docker.exe on Windows, and passes on another failure", async () => {
      const fixture: SourceFixture = new SourceFixture();
      const windows: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      windows.fileSystem.files.set("C:\\Docker\\docker.exe", "");
      windows.runner.answers.set("C:\\Docker\\docker.exe", "web\n");

      assert.deepEqual(await fixture.choicesAsync("docker stop ", "/work", environment), []);
      fixture.fileSystem.files.set("/usr/bin/docker", "");
      assert.deepEqual(await fixture.choicesAsync("docker stop ", "/work", environment), []);
      assert.deepEqual(await windows.choicesAsync("docker stop ", "C:\\work", { Path: "C:\\Docker" }, TerminalShellKind.PowerShell), [new Choice("web", "web", "Container")]);
      fixture.runner.answers.set("/usr/bin/docker", new RangeError("broken"));
      await assert.rejects(fixture.choicesAsync("docker stop ", "/work", environment), RangeError);
    });
  });

  describe("on Windows", () => {
    it("lists PATH's programs by PATHEXT, whatever the variables' case, without their extension, and builtins in any case", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.files.set("C:\\Tools\\npm.cmd", String.empty);
      fixture.fileSystem.files.set("C:\\Tools\\Node.EXE", String.empty);
      fixture.fileSystem.files.set("C:\\Tools\\notes.txt", String.empty);
      const environment: Readonly<Record<string, string>> = { Path: "C:\\Tools", PathExt: ".EXE;.CMD;" };

      assert.deepEqual(await fixture.choicesAsync("n", "C:\\work", environment, TerminalShellKind.PowerShell), [
        new Choice("New-Item", "New-Item", "Command"),
        new Choice("Node", "Node", "Command"),
        new Choice("npm", "npm", "Command")
      ]);
      assert.deepEqual(await fixture.choicesAsync("note", "C:\\work", { PATH: "C:\\Tools" }, TerminalShellKind.PowerShell), []);
      fixture.fileSystem.files.set("C:\\Tools\\notepad.com", String.empty);
      assert.deepEqual(await fixture.choicesAsync("note", "C:\\work", { PATH: "C:\\Tools" }, TerminalShellKind.PowerShell),
        [new Choice("notepad", "notepad", "Command")]);
    });

    it("lists PowerShell's paths with its separator, quoted where they must be, from the home folder too", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.folders.add("C:\\work\\My Docs");
      fixture.fileSystem.folders.add("C:\\Users\\a\\Desktop");
      fixture.fileSystem.files.set("C:\\Tools\\npm.cmd", String.empty);

      assert.deepEqual(await fixture.completeAsync("cd m", "C:\\work", {}, TerminalShellKind.PowerShell), new Completion(3, [new Choice("'My Docs\\", "My Docs\\", "Folder")]));
      assert.deepEqual(await fixture.choicesAsync("cd ~\\D", "C:\\work", {}, TerminalShellKind.PowerShell), [new Choice("~\\Desktop\\", "Desktop\\", "Folder")]);
      assert.deepEqual(await fixture.choicesAsync("cd ~/D", "C:\\work", {}, TerminalShellKind.PowerShell), [new Choice("~/Desktop/", "Desktop/", "Folder")]);
      assert.deepEqual(await fixture.choicesAsync("C:\\Tools\\N", "C:\\work", {}, TerminalShellKind.PowerShell), [new Choice("C:\\Tools\\npm.cmd", "npm.cmd", "File")]);
    });

    it("reads Git Bash's drive paths, and lists nothing for its paths outside a drive", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.folders.add("C:\\work\\src");
      fixture.fileSystem.folders.add("D:\\data");
      fixture.fileSystem.folders.add("C:\\work");

      assert.deepEqual(await fixture.choicesAsync("cd s", "/c/work"), [new Choice("src/", "src/", "Folder")]);
      assert.deepEqual(await fixture.choicesAsync("cd w", "/c"), [new Choice("work/", "work/", "Folder")]);
      assert.deepEqual(await fixture.choicesAsync("cd /d/", "/c/work"), [new Choice("/d/data/", "data/", "Folder")]);
      assert.deepEqual(await fixture.choicesAsync("cd /usr/", "/c/work"), []);
      assert.deepEqual(await fixture.choicesAsync("cd ", "/usr/share"), []);
      assert.deepEqual(await fixture.choicesAsync("git checkout ", "/usr/share", { PATH: "C:\\Git\\cmd" }), []);
    });

    it("reads Git Bash's /tmp as the temporary folder TEMP names, and lists nothing there without an absolute TEMP", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.folders.add("C:\\Temp\\names");
      fixture.fileSystem.files.set("C:\\Temp\\names\\a b", String.empty);
      fixture.fileSystem.files.set("C:\\Temp\\top", String.empty);
      const environment: Readonly<Record<string, string>> = { Temp: "C:\\Temp" };

      assert.deepEqual(await fixture.choicesAsync("cat a", "/tmp/names", environment), [new Choice("a\\ b", "a b", "File")]);
      assert.deepEqual(await fixture.choicesAsync("cat /tmp/t", "/c/work", environment), [new Choice("/tmp/top", "top", "File")]);
      assert.deepEqual(await fixture.choicesAsync("cat t", "/tmp", environment), [new Choice("top", "top", "File")]);
      assert.deepEqual(await fixture.choicesAsync("cat t", "/tmpx", environment), []);
      assert.deepEqual(await fixture.choicesAsync("cat t", "/tmp", { TEMP: "Temp" }), []);
      assert.deepEqual(await fixture.choicesAsync("cat t", "/tmp"), []);
    });

    it("lists branches and scripts after a command typed with its extension, in any case", async () => {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      fixture.fileSystem.files.set("C:\\Git\\cmd\\git.exe", String.empty);
      fixture.runner.answers.set("C:\\Git\\cmd\\git.exe", "refs/heads/main\r\n");
      fixture.fileSystem.files.set("C:\\work\\package.json", "{\"scripts\":{\"build\":\"tsc\"}}");
      const environment: Readonly<Record<string, string>> = { PATH: "C:\\Git\\cmd" };

      assert.deepEqual(await fixture.choicesAsync("Git.exe checkout ", "/c/work", environment), [new Choice("main", "main", "Branch")]);
      assert.deepEqual(fixture.runner.runs[0]?.args[1], "C:\\work");
      assert.deepEqual(await fixture.choicesAsync("NPM.cmd run ", "C:\\work", environment, TerminalShellKind.PowerShell), [new Choice("build", "build", "Script")]);
    });
  });

  describe("in Command Prompt", () => {
    const COMPUTER: Readonly<Record<string, string>> = { Path: "C:\\bin;\\\\server\\bin;Z:\\bin;\"C:\\more\"", PATHEXT: ".EXE;.CMD" };

    function createWindows(): SourceFixture {
      const fixture: SourceFixture = new SourceFixture("win32", "C:\\Users\\a");
      for (const file of ["C:\\work\\setup.cmd", "C:\\work\\s&t.txt", "C:\\work\\s 100%.txt", "C:\\bin\\setx.exe", "C:\\more\\setfile.cmd", "C:\\bin\\set.txt"])
        fixture.fileSystem.files.set(file, String.empty);
      fixture.fileSystem.folders.add("C:\\work\\s src");
      return fixture;
    }

    function choicesAsync(fixture: SourceFixture, line: string, folder: string = "C:\\work"): Promise<readonly Choice[]> {
      return fixture.choicesAsync(line, folder, COMPUTER, TerminalShellKind.CommandPrompt);
    }

    it("lists files as Command Prompt reads them, a special name quoted and one with a percent sign left out", async () => {
      assert.deepEqual(await choicesAsync(createWindows(), "type s"), [new Choice("\"s src\\", "s src\\", "Folder"), new Choice("\"s&t.txt\"", "s&t.txt", "File"), new Choice("setup.cmd", "setup.cmd", "File")]);
    });

    it("lists its own commands and the programs of PATH's local folders for the first word, opening no share or network drive", async () => {
      const fixture: SourceFixture = createWindows();

      assert.deepEqual((await choicesAsync(fixture, "set")).map(t => t.label), ["set", "setfile", "setlocal", "setx"]);
      assert.deepEqual([...fixture.fileSystem.listed].sort(), ["C:\\bin", "C:\\more"]);
    });

    it("lists npm's scripts, and never runs git for a branch", async () => {
      const fixture: SourceFixture = createWindows();
      fixture.fileSystem.files.set("C:\\work\\package.json", "{ \"scripts\": { \"build\": \"tsc\" } }");
      fixture.fileSystem.files.set("C:\\bin\\git.exe", String.empty);
      fixture.fileSystem.files.set("C:\\work\\node_modules\\.bin\\tool.cmd", String.empty);

      assert.deepEqual([(await choicesAsync(fixture, "npm run b")).map(t => t.label), (await choicesAsync(fixture, "npx to")).map(t => t.label), await choicesAsync(fixture, "git switch ma"), fixture.runner.runs],
        [["build"], ["tool"], [], []]);
    });

    it.each([["type s", "\\\\server\\share"], ["type s", "Z:\\work"], ["type s", "C:\\work\\aux"], ["cd \\\\server\\", "C:\\work"], ["cd \\\\server\\share\\s", "C:\\work"], ["cd //server/", "C:\\work"], ["dir /", "C:\\work"],
      ["type D:name", "C:\\work"], ["type C:s", "C:\\work"], ["type %TEMP%\\s", "C:\\work"], ["type a.\\s", "C:\\work"], ["type a \\s", "Z:\\work"]])(
      "leaves Tab to Command Prompt for %s in %s, without a look at the disk", async (line, folder) => {
        const fixture: SourceFixture = createWindows();
        fixture.fileSystem.refusesTargets = true;

        assert.deepEqual([await choicesAsync(fixture, line, folder), fixture.fileSystem.listed], [[], []]);
      });

    it("lists the folder above and a rooted one, and leaves Tab alone in a folder that is a link to a share", async () => {
      const fixture: SourceFixture = createWindows();
      fixture.fileSystem.folders.add("C:\\work\\deep");
      fixture.fileSystem.links.set("C:\\out", true);
      fixture.fileSystem.linkTargets.set("C:\\out", "\\\\server\\share");
      fixture.fileSystem.refusesTargets = true;

      assert.deepEqual([(await choicesAsync(fixture, "type ..\\setup", "C:\\work\\deep")).map(t => t.text), (await choicesAsync(fixture, "type C:\\bin\\setx")).map(t => t.text), await choicesAsync(fixture, "type s", "C:\\out")],
        [["..\\setup.cmd"], ["C:\\bin\\setx.exe"], []]);
    });
  });
});
