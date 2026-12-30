/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import path from "node:path";

import { FakeModuleLog } from "@noldova/desktop.runtime/testing";
import { TerminalShellKind, type TerminalCommandDescriptions } from "@noldova/terminal.protocol";
import { describe, it, vi } from "vitest";

import { CommandTimedOutException } from "../../src/exceptions/command-timed-out.exception.ts";
import type { IShellAdapter } from "../../src/interfaces/i-shell-adapter.ts";
import { Resources } from "../../src/resources.ts";
import { CommandDescriber } from "../../src/services/command-describer.ts";
import { ShellAdapters } from "../../src/services/shell-adapters.ts";
import { FakeCommandRunner } from "../fixtures/fake-command-runner.fixture.ts";
import { ShellFixture } from "../fixtures/shell.fixture.ts";

const BASH: string = "/bin/bash";
const PWSH: string = "C:/Program Files/PowerShell/7/pwsh.exe";

class DescriberFixture {
  public readonly runner: FakeCommandRunner = new FakeCommandRunner();
  public readonly log: FakeModuleLog = new FakeModuleLog();
  public readonly describer: CommandDescriber = new CommandDescriber(this.runner, this.log);

  public async describeAsync(names: readonly string[], kind: TerminalShellKind = TerminalShellKind.Bash,
    program: string = BASH, environment: Readonly<Record<string, string>> = { PATH: "/usr/bin" }): Promise<readonly (readonly string[])[]> {
    const descriptions: TerminalCommandDescriptions = await this.describer.describeAsync(kind, program, names, environment);
    return descriptions.items.map(t => [t.name, t.description]);
  }

  public scriptOf(run: number): string {
    return Buffer.from(this.runner.runs[run]?.args.at(-1) ?? String.empty, Resources.base64Encoding).toString(Resources.utf16Encoding);
  }
}

describe("CommandDescriber", () => {
  describe("for bash and zsh", () => {
    it("gives each asked name's whatis line, from one run of up to six names, a section 1, 8 or 6 page over another and the name's own page over one listing it, in the order asked", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      fixture.runner.answers.set(BASH, [
        "builtin(1), cd(1), printf(1) - shell built-in commands",
        "printf (3)           - formatted output conversion",
        "ls (1)               - list   directory" + String.fromCharCode(7) + "contents",
        "printf (1)           - format and print data",
        "git(1), git-help(1) - the stupid content tracker",
        "systemctl (8)        - Control the systemd system and service manager",
        "intro - no section here",
        "nope: nothing appropriate."
      ]
        .join("\n"));

      assert.deepEqual(await fixture.describeAsync(["git", "ls", "nope", "printf", "systemctl", "git-help"]), [
        ["git", "the stupid content tracker"],
        ["ls", "list directory contents"],
        ["printf", "format and print data"],
        ["systemctl", "Control the systemd system and service manager"],
        ["git-help", "the stupid content tracker"]
      ]);
      assert.deepEqual(fixture.runner.runs.map(t => [t.file, t.args, t.timeoutMilliseconds]), [[BASH,
        ["-c", Resources.whatisScript, Resources.whatisScriptName, "git", "ls", "nope", "printf", "systemctl", "git-help"], Resources.describeMilliseconds]]);
      assert.deepEqual(fixture.runner.environments, [{ PATH: "/usr/bin" }]);
    });

    it("splits more than six names into runs of six, four at once, and starts the next run when one ends", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      const answer: PromiseWithResolvers<string> = Promise.withResolvers<string>();
      const names: readonly string[] = Array.from({ length: 27 }, (_t, i) => `tool${i}`);
      fixture.runner.answers.set(BASH, answer.promise);

      const described: Promise<readonly (readonly string[])[]> = fixture.describeAsync(names);
      const started: number = fixture.runner.runs.length;
      answer.resolve(names.map(t => `${t} (1) - the ${t} tool`).join("\n"));

      assert.deepEqual([started, (await described).length, fixture.runner.runs.map(t => t.args.slice(3).length)], [4, 27, [6, 6, 6, 6, 3]]);
    });

    it("keeps the answers of the runs that finish when another times out, logs it, gives none for its names for five minutes, then asks them again", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const fixture: DescriberFixture = new DescriberFixture();
        const names: readonly string[] = Array.from({ length: 12 }, (_t, i) => `tool${i}`);
        const lines: string = names.map(t => `${t} (1) - the ${t} tool`).join("\n");
        fixture.runner.answers.set(BASH, lines);
        fixture.runner.answersByLastArgument.set("tool11", new CommandTimedOutException("bash", Resources.describeMilliseconds));

        const described: readonly (readonly string[])[] = await fixture.describeAsync(names);
        const cached: readonly (readonly string[])[] = await fixture.describeAsync(names);
        vi.setSystemTime(Date.now() + Resources.describeRetryMilliseconds);
        fixture.runner.answersByLastArgument.clear();
        const again: readonly (readonly string[])[] = await fixture.describeAsync(names);

        const first: readonly (readonly string[])[] = names.slice(0, 6).map(t => [t, `the ${t} tool`]);
        assert.deepEqual([described, cached, again.length, fixture.runner.runs.map(t => t.args.slice(3)), fixture.log.callsOf("write").length],
          [first, first, 12, [names.slice(0, 6), names.slice(6), names.slice(6)], 1]);
        assert.match(String(fixture.log.callsOf("write")[0]?.[0]), /^The lookup of 6 commands' descriptions gave up, so they show none: /u);
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("runs zsh with -f, which reads only /etc/zshenv, and bash without BASH_ENV, which reads no startup file", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      fixture.runner.answers.set(BASH, String.empty);
      fixture.runner.answers.set("/bin/zsh", String.empty);

      await fixture.describeAsync(["ls"], TerminalShellKind.Bash, BASH, { PATH: "/usr/bin", BASH_ENV: "/home/a/.bashrc" });
      await fixture.describeAsync(["ls"], TerminalShellKind.Zsh, "/bin/zsh");

      assert.deepEqual([fixture.runner.runs.map(t => t.args.slice(0, 2)), fixture.runner.environments],
        [[["-c", Resources.whatisScript], ["-f", "-c"]], [{ PATH: "/usr/bin" }, { PATH: "/usr/bin" }]]);
    });

    it("runs whatis for fish through /bin/sh, since fish reads no -c script as sh does, with the terminal's environment", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      fixture.runner.answers.set("/bin/sh", "ls (1) - list directory contents");

      const described: readonly (readonly string[])[] = await fixture.describeAsync(["ls"], TerminalShellKind.Fish, "/usr/bin/fish");

      assert.deepEqual([described, fixture.runner.runs.map(t => [t.file, t.args]), fixture.runner.environments],
        [[["ls", "list directory contents"]], [["/bin/sh", ["-c", Resources.whatisScript, "describe", "ls"]]], [{ PATH: "/usr/bin" }]]);
    });

    it("gives none on a system without whatis or manual pages, as a minimized Ubuntu or Git Bash, and asks no more for those names", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      fixture.runner.answers.set(BASH, String.empty);

      const described: readonly (readonly string[])[] = await fixture.describeAsync(["ls", "git"]);
      await fixture.describeAsync(["ls", "git"]);

      assert.deepEqual([described, fixture.runner.runs.length, fixture.log.callsOf("write")], [[], 1, []]);
    });

    it("asks Windows for the programs Git Bash's whatis doesn't describe, by their file description, and nothing where SystemRoot isn't set", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      const gitBash: string = "C:/Program Files/Git/bin/bash.exe";
      const powerShell: string = path.win32.join("C:/Windows", ...Resources.windowsPowerShellPath);
      fixture.runner.answers.set(gitBash, "ls (1) - list directory contents");
      fixture.runner.answers.set(powerShell, "0	Git for Windows");
      fixture.runner.answers.set(`${gitBash}x`, "");

      const described: readonly (readonly string[])[] = await fixture.describeAsync(["ls", "git", "cd"], TerminalShellKind.Bash, gitBash, { SystemRoot: "C:/Windows" });
      const unset: readonly (readonly string[])[] = await fixture.describeAsync(["notepad"], TerminalShellKind.Bash, `${gitBash}x`, {});

      assert.deepEqual([described, unset, fixture.runner.runs.map(t => t.file)], [[["ls", "list directory contents"], ["git", "Git for Windows"]], [],
        [gitBash, powerShell, `${gitBash}x`]]);
      assert.match(fixture.scriptOf(1), /^[$]names = @[(]'git', 'cd'[)]$/mu);
      assert.match(fixture.scriptOf(1), /-CommandType Application/u);
    });

    it("keeps a line to its first 200 characters", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      fixture.runner.answers.set(BASH, `long (1) - ${"a".repeat(300)}`);

      assert.deepEqual(await fixture.describeAsync(["long"]), [["long", "a".repeat(Resources.maximumDescribedLength)]]);
    });

    it("looks each name up once for the shell's kind and program, a name with no description too, and asks once for a name asked twice", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      fixture.runner.answers.set(BASH, "ls (1) - list directory contents");
      fixture.runner.answers.set("/bin/zsh", "ls (1) - list directory contents");

      await fixture.describeAsync(["ls", "nope", "ls"]);
      const again: readonly (readonly string[])[] = await fixture.describeAsync(["nope", "ls"]);
      await fixture.describeAsync(["ls"], TerminalShellKind.Zsh, "/bin/zsh");

      assert.deepEqual([again, fixture.runner.runs.map(t => [t.file, t.args.slice(t.args.indexOf(Resources.whatisScriptName) + 1)])],
        [[["ls", "list directory contents"]], [[BASH, ["ls", "nope"]], ["/bin/zsh", ["ls"]]]]);
    });

    it("joins a lookup still under way for the same name, and asks only the names it doesn't hold", async () => {
      const fixture: DescriberFixture = new DescriberFixture();
      const answer: PromiseWithResolvers<string> = Promise.withResolvers<string>();
      fixture.runner.answers.set(BASH, answer.promise);

      const first: Promise<readonly (readonly string[])[]> = fixture.describeAsync(["ls"]);
      const second: Promise<readonly (readonly string[])[]> = fixture.describeAsync(["cat", "ls"]);
      answer.resolve("ls (1) - list directory contents\ncat (1) - concatenate files and print on the standard output");

      assert.deepEqual([await first, await second, fixture.runner.runs.map(t => t.args.slice(3))], [[["ls", "list directory contents"]],
        [["cat", "concatenate files and print on the standard output"], ["ls", "list directory contents"]], [["ls"], ["cat"]]]);
    });

    it("asks nothing for a name that could pass for an option or holds a shell's special character, and gives none", async () => {
      const fixture: DescriberFixture = new DescriberFixture();

      assert.deepEqual([await fixture.describeAsync(["-rf", "a b", "$(id)", "'x'"]), fixture.runner.runs], [[], []]);
    });
  });

  it("gives PowerShell's synopsis or file description of each name, ignoring case, from one hidden run", async () => {
    const fixture: DescriberFixture = new DescriberFixture();
    fixture.runner.answers.set(PWSH, ["0\tGets the contents of the clipboard.", "2\tGit for Windows", "junk", "9\tout of range", "1\t "].join("\r\n"));

    const described: readonly (readonly string[])[] = await fixture.describeAsync(["Get-Clipboard", "prompt", "git"], TerminalShellKind.PowerShell, PWSH);
    const again: readonly (readonly string[])[] = await fixture.describeAsync(["GET-CLIPBOARD"], TerminalShellKind.PowerShell, PWSH);

    assert.deepEqual([described, again, fixture.runner.runs.length, fixture.runner.runs[0]?.args.slice(0, -1)], [
      [["Get-Clipboard", "Gets the contents of the clipboard."], ["git", "Git for Windows"]], [["GET-CLIPBOARD", "Gets the contents of the clipboard."]], 1,
      Resources.environmentReadArguments]);
    assert.match(fixture.scriptOf(0), /^[$]names = @[(]'Get-Clipboard', 'prompt', 'git'[)]$/mu);
  });

  it("gives PowerShell's common cmdlets and aliases their own line, ignoring case, without a run, since Windows has no help files until Update-Help", async () => {
    const fixture: DescriberFixture = new DescriberFixture();
    fixture.runner.answers.set(PWSH, "0\tGit for Windows");

    const described: readonly (readonly string[])[] = await fixture.describeAsync(["get-childitem", "ls", "git"], TerminalShellKind.PowerShell, PWSH);
    const own: readonly (readonly string[])[] = await fixture.describeAsync(["Set-Location"], TerminalShellKind.PowerShell, PWSH);
    const bash: readonly (readonly string[])[] = await fixture.describeAsync(["ls"]);

    assert.deepEqual([described, own, bash, fixture.runner.runs.filter(t => t.file === PWSH).length], [[["get-childitem", "List the files and folders in a location"],
      ["ls", "List the files and folders in a location"], ["git", "Git for Windows"]], [["Set-Location", "Change the current folder"]], [], 1]);
    assert.match(fixture.scriptOf(0), /^[$]names = @[(]'git'[)]$/mu);
  });

  it("gives none for Command Prompt and other shells, and asks nothing", async () => {
    const fixture: DescriberFixture = new DescriberFixture();

    for (const kind of [TerminalShellKind.CommandPrompt, TerminalShellKind.Other])
      assert.deepEqual(await fixture.describeAsync(["ls"], kind), []);
    assert.deepEqual(fixture.runner.runs, []);
  });

  it("runs whatis in a WSL distribution through its adapter, with /bin/sh there", async () => {
    const fixture: DescriberFixture = new DescriberFixture();
    const adapter: IShellAdapter | null = new ShellAdapters(true).of(ShellFixture.ofDistribution("Ubuntu"));
    fixture.runner.answers.set("C:\\wsl.exe", "ls (1) - list directory contents");

    const descriptions: TerminalCommandDescriptions = await fixture.describer.describeAsync(TerminalShellKind.Wsl, "wsl-Ubuntu", ["ls"], {}, adapter);

    assert.deepEqual([descriptions.items.map(t => [t.name, t.description]), fixture.runner.runs.map(t => [t.file, t.args])], [
      [["ls", "list directory contents"]], [["C:\\wsl.exe", ["-d", "Ubuntu", "--exec", "/bin/sh", "-c", Resources.whatisScript, "describe", "ls"]]]]);
  });

  it("passes on an error other than a failed lookup, and asks again next time", async () => {
    const fixture: DescriberFixture = new DescriberFixture();
    fixture.runner.answers.set(BASH, new TypeError("broken"));

    await assert.rejects(fixture.describeAsync(["ls"]), TypeError);
    fixture.runner.answers.set(BASH, "ls (1) - list directory contents");

    assert.deepEqual([await fixture.describeAsync(["ls"]), fixture.log.callsOf("write")], [[["ls", "list directory contents"]], []]);
  });
});
