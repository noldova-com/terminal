/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";

import { FakeModuleLog, FakeRuntimePartContext } from "@noldova/desktop.runtime/testing";
import { TerminalShellKind } from "@noldova/terminal.protocol";
import { afterAll, beforeAll, describe, it } from "vitest";

import type { IPtyProcess } from "../../src/interfaces/i-pty-process.ts";
import type { OneShotLaunch } from "../../src/models/one-shot-launch.ts";
import { Shell } from "../../src/models/shell.ts";
import type { VisualStudioInstallation } from "../../src/models/visual-studio-installation.ts";
import { CommandRunner } from "../../src/services/command-runner.ts";
import { ContextPtySpawner } from "../../src/services/context-pty-spawner.ts";
import { FileSystemReader } from "../../src/services/file-system.reader.ts";
import { LogFile } from "../../src/services/log-file.ts";
import { OneShotCommand } from "../../src/services/one-shot-command.ts";
import { PowerShellModules } from "../../src/services/power-shell-modules.ts";
import { ShellLocator } from "../../src/services/shell-locator.ts";
import { SshHosts } from "../../src/services/ssh-hosts.ts";
import { VisualStudioReader } from "../../src/services/visual-studio.reader.ts";
import { AgentHostFixture } from "../fixtures/agent-host.fixture.ts";
import { SupervisedTerminals } from "../fixtures/supervised-terminals.fixture.ts";

const CMD: string = "C:\\Windows\\System32\\cmd.exe";
const POWERSHELL: string = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const WINDOWS_ONLY: string = "Command Prompt, Visual Studio's developer shells and WSL run only on Windows.";
const RUN_MS: number = 30_000;

class OneShotRun {
  public readonly output: string;
  public readonly exitCode: number | undefined;

  public constructor(output: string, exitCode: number | undefined) {
    this.output = output;
    this.exitCode = exitCode;
  }
}

class ShellCheck {
  public readonly command: string;
  public readonly expected: (shell: Shell) => RegExp;

  public constructor(command: string, expected: (shell: Shell) => RegExp) {
    this.command = command;
    this.expected = expected;
  }
}

class OneShotRuns {
  public static async runAsync(context: FakeRuntimePartContext, environment: Readonly<Record<string, string>>, shell: Shell, command: string,
    folder: string = tmpdir()): Promise<OneShotRun> {
    const launch: OneShotLaunch = OneShotCommand.toLaunch(shell, command);
    const pty: IPtyProcess = await new ContextPtySpawner(context)
      .spawnAsync(launch.file, launch.args, folder, 200, 30, { ...environment, ...launch.environment }, false);
    const limit: AbortSignal = AbortSignal.timeout(RUN_MS);
    return await new Promise<OneShotRun>((resolve, reject) => {
      let output: string = String.empty;
      limit.addEventListener("abort", () => reject(new Error(`${shell.id} did not exit within ${RUN_MS} ms: ${output}`)), { once: true });
      pty.onData(t => output += t);
      pty.onExit(t => resolve(new OneShotRun(output.replaceAll(/\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/gu, String.empty), t.exitCode)));
    });
  }

  public static async runWindowsPowerShellAsync(command: string, environment: Readonly<Record<string, string>>): Promise<string> {
    const shell: ChildProcessWithoutNullStreams = spawn(POWERSHELL, ["-NoProfile", "-Command", command], { env: environment, windowsHide: true, timeout: RUN_MS });
    const ended: Promise<number | null> = new Promise((resolve, reject) => shell.once("error", reject).once("close", resolve));
    shell.stdin.end();
    return (await Promise.all([text(shell.stdout), text(shell.stderr), ended])).map(t => String(t)).join("\n");
  }

  public static async addModuleAsync(folder: string, name: string, command: string, answer: string): Promise<void> {
    await mkdir(path.join(folder, name));
    await writeFile(path.join(folder, name, `${name}.psm1`), `function ${command} { '${answer}' }`);
    await writeFile(path.join(folder, name, `${name}.psd1`), `@{ RootModule = '${name}.psm1'; ModuleVersion = '1.0.0'; FunctionsToExport = @('${command}') }`);
  }

  public static async listInstallationsAsync(context: FakeRuntimePartContext): Promise<readonly string[]> {
    const programFilesX86: string | undefined = process.env["ProgramFiles(x86)"];
    if (Object.isUndefined(programFilesX86))
      return [];
    const vswhere: string = path.win32.join(programFilesX86, "Microsoft Visual Studio", "Installer", "vswhere.exe");
    if (!await new FileSystemReader().isFileAsync(vswhere))
      return [];
    const listed: unknown = JSON.parse(await new CommandRunner(context).runAsync(vswhere, ["-products", "*", "-prerelease", "-utf8", "-format", "json"], 60_000));
    assert.ok(Array.isArray(listed), `vswhere wrote ${String(listed)}`);
    return listed.map((t: unknown) => {
      assert.ok(Object.isObject(t) && "instanceId" in t && "installationVersion" in t, `vswhere listed ${JSON.stringify(t)}`);
      return `${String(t.instanceId)} ${String(t.installationVersion)}`;
    });
  }
}

describe("OneShotCommand with this computer's Windows shells: Command Prompt, and each Visual Studio developer shell and WSL distribution installed", () => {
  const environment: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((t): t is [string, string] => !Object.isUndefined(t[1])));
  let terminals: SupervisedTerminals;
  let context: FakeRuntimePartContext;

  beforeAll(async () => {
    terminals = await SupervisedTerminals.createAsync();
    context = new FakeRuntimePartContext();
    context.answer("startProcessAsync", t => terminals.processes.startAsync(SupervisedTerminals.moduleId, t));
    context.answer("startPseudoTerminalAsync", t => terminals.startAsync(t));
  });

  afterAll(async () => {
    await terminals.endAsync();
  });

  it("gives Command Prompt a quoted command, its operators and its escapes as they are, and its exit code", async test => {
    test.skip(process.platform !== "win32", WINDOWS_ONLY);
    const { output, exitCode }: OneShotRun = await OneShotRuns.runAsync(context, environment, new Shell("cmd", "Command Prompt", TerminalShellKind.CommandPrompt, CMD, [], true),
      "echo \"a b\" & echo \"one&two\" & echo three^&four^^ & echo \"bang!\" & echo \"q^^\" & exit 3");

    assert.deepEqual(["\"a b\"", "\"one&two\"", "three&four^", "\"bang!\"", "\"q^^\""].map(t => output.includes(t)), [true, true, true, true, true],
      output);
    assert.equal(exitCode, 3);
  });

  it("answers the pseudo console's opening question without the answer reaching the command's input or output", async test => {
    test.skip(process.platform !== "win32", WINDOWS_ONLY);
    const signal: AbortSignal = AbortSignal.timeout(RUN_MS);
    const fixture: AgentHostFixture = new AgentHostFixture("win32", new ContextPtySpawner(context));
    const command: OneShotCommand = new OneShotCommand(fixture.host, new Shell("cmd", "Command Prompt", TerminalShellKind.CommandPrompt, CMD, [], true), tmpdir(),
      "echo ready& set /p KEYS=& set KEYS", 0, new LogFile(fixture.writer, "/logs/t1.log", fixture.log), fixture.log);
    try {
      while (!signal.aborted && !command.readSince(0).text.includes("ready"))
        await command.waitForOutputAsync(command.readSince(0).endOffset, RUN_MS, signal);
      command.write("typed\r");
      await command.waitForEndAsync(RUN_MS, signal);

      const text: string = command.readSince(0).text;
      assert.match(text, /^KEYS=typed$/mu, JSON.stringify(text));
      assert.equal(text.includes("?1;2c"), false, JSON.stringify(text));
      assert.equal(command.exitCode, 0);
    }
    finally {
      await command.endAsync();
      await AgentHostFixture.endLeftAsync();
    }
  });

  it("answers from Windows PowerShell's own modules without looking through the others, and still finds a person's own", async test => {
    test.skip(process.platform !== "win32", WINDOWS_ONLY);
    const folder: string = await mkdtemp(path.join(tmpdir(), "one shot "));
    try {
      await OneShotRuns.addModuleAsync(folder, "Replacing", "Write-Output", "replaced");
      await OneShotRuns.addModuleAsync(folder, "Person", "Get-Person", "found");
      const own: Record<string, string> = Object.fromEntries(Object.entries(environment).filter(([t]) => t.toLowerCase() !== "psmodulepath"));

      const { output, exitCode }: OneShotRun = await OneShotRuns.runAsync(context, { ...own, PSModulePath: folder, PSExecutionPolicyPreference: "Bypass" },
        new Shell("powershell", "Windows PowerShell", TerminalShellKind.PowerShell, POWERSHELL, [], false), "Write-Output own; Get-Person; exit 4", folder);

      assert.deepEqual(output.trim().split(/\s+/u), ["own", "found"], output);
      assert.equal(exitCode, 4, output);
    }
    finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it.for(["FullLanguage", "ConstrainedLanguage"])("leaves a Windows PowerShell command as it is when the modules can't load, in %s", async (language, test) => {
    test.skip(process.platform !== "win32", WINDOWS_ONLY);
    const folder: string = await mkdtemp(path.join(tmpdir(), "one shot "));
    try {
      await mkdir(path.join(folder, "Modules"));
      for (const name of ["Utility", "Management"])
        await OneShotRuns.addModuleAsync(path.join(folder, "Modules"), `Microsoft.PowerShell.${name}`, "Get-Nothing", "nothing");
      const replaced: readonly string[] = ["psmodulepath", "psexecutionpolicypreference"];
      const own: Record<string, string> = Object.fromEntries(Object.entries(environment).filter(([t]) => !replaced.includes(t.toLowerCase())));
      const restricted: Record<string, string> = { ...own, PSModulePath: folder, PSExecutionPolicyPreference: "Restricted" };
      const command: string = "$?; $Error.Count; echo made\n[IO.File]::Exists('a')\nZz-Missing\n$Error.Count\n[string]$ExecutionContext.SessionState.LanguageMode\n" +
        `Import-Module '${path.join(folder, "Modules", "Microsoft.PowerShell.Utility")}'\nexit 3`;
      const locked: string = `$ExecutionContext.SessionState.LanguageMode = '${language}'; `;

      const [before, after]: readonly string[] = await Promise.all([`\n${command}`, PowerShellModules.loadBefore(command).replace("$PSHOME", () => `'${folder}'`)]
        .map(t => OneShotRuns.runWindowsPowerShellAsync(locked + t, restricted)));

      assert.equal(after, before);
      assert.match(String(after), new RegExp(`^${language}\\s*$`, "mu"));
      assert.match(String(after).replaceAll(/\s+/gu, " "), /scripts is disabled.* 3$/u);
    }
    finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("runs a command after a Command Prompt's start, in a Command Prompt of its own rather than one in the terminal's folder", async test => {
    test.skip(process.platform !== "win32", WINDOWS_ONLY);
    const folder: string = await mkdtemp(path.join(tmpdir(), "one shot "));
    try {
      const start: string = path.join(folder, "start&go (x86).bat");
      await writeFile(start, ["@set NOLDOVA_PROBE=probe", ...[1, 2, 3, 4, 5].map(t => `@set "NOLDOVA_ARGUMENT_${t}=%~${t}"`), "@set NOLDOVA_ARGUMENT_",
        "@if \"!!\"==\"\" (echo DELAYED) else (echo NOT DELAYED)", String.empty]
        .join("\r\n"));
      await writeFile(path.join(folder, "cmd.bat"), "@echo WRONG COMMAND PROMPT\r\n");
      const shell: Shell = new Shell("cmd-start", "Started Command Prompt", TerminalShellKind.CommandPrompt, CMD,
        ["/k", start, "-x=c^d", "a!b", "%OS%", "100%", "with space"], false);

      const { output, exitCode }: OneShotRun = await OneShotRuns.runAsync(context, environment, shell, "echo \"one&two\" & echo P=%NOLDOVA_PROBE%=& echo \"Q=%NOLDOVA_PROBE%\" & echo \"100%\" & " +
        "echo bang! & echo caret^^ & echo \"bang!\" & echo \"q^^\" & if defined NOLDOVA_TERMINAL_COMMAND (echo LEAKED & exit 6) else (echo CLEAN & exit 5)",
        folder);

      assert.deepEqual(["NOLDOVA_ARGUMENT_1=-x=c^d", "NOLDOVA_ARGUMENT_2=a!b", "NOLDOVA_ARGUMENT_3=Windows_NT", "NOLDOVA_ARGUMENT_4=100%",
        "NOLDOVA_ARGUMENT_5=with space", "NOT DELAYED"]
        .map(t => output.includes(t)), [true, true, true, true, true, true], output);
      assert.deepEqual(["\"one&two\"", "P=probe=", "\"Q=probe\"", "\"100%\"", "bang!", "caret^", "\"bang!\"", "\"q^^\"", "CLEAN", "WRONG"]
        .map(t => output.includes(t)), [true, true, true, true, true, true, true, true, true, false], output);
      assert.equal(exitCode, 5, output);
    }
    finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("runs no command after a Command Prompt's start that fails, and ends with the start's exit code", async test => {
    test.skip(process.platform !== "win32", WINDOWS_ONLY);
    const folder: string = await mkdtemp(path.join(tmpdir(), "one shot "));
    try {
      const start: string = path.join(folder, "failing start.bat");
      await writeFile(start, "@echo STARTED\r\n@exit /b 3\r\n");
      const shell: Shell = new Shell("cmd-failing", "Failing Command Prompt", TerminalShellKind.CommandPrompt, CMD, ["/k", start], false);

      const { output, exitCode }: OneShotRun = await OneShotRuns.runAsync(context, environment, shell, "echo RAN^:YES & exit 5", folder);

      assert.deepEqual(["STARTED", "RAN:YES"].map(t => output.includes(t)), [true, false], output);
      assert.equal(exitCode, 3, output);
    }
    finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("runs a command after each developer shell's start, with its variables, and in each WSL distribution, with its exit code", async test => {
    test.skip(process.platform !== "win32", WINDOWS_ONLY);
    const listed: readonly string[] = await OneShotRuns.listInstallationsAsync(context);
    const runner: CommandRunner = new CommandRunner(context);
    const located: readonly Shell[] = await new ShellLocator(process.platform, process.arch, process.env, null, new FileSystemReader(), runner, new FakeModuleLog(),
      new SshHosts(new FileSystemReader(), path.join(tmpdir(), "terminal-no-ssh"), new FakeModuleLog()))
      .locateAsync();
    const installations: readonly VisualStudioInstallation[] = await new VisualStudioReader(runner, new FileSystemReader(), process.env["ProgramFiles(x86)"])
      .readAsync();
    const shells: readonly Shell[] = located.filter(t => t.kind === TerminalShellKind.Wsl || t.id.startsWith("vs-"));
    const checks: ReadonlyMap<TerminalShellKind, ShellCheck> = new Map([
      [TerminalShellKind.CommandPrompt, new ShellCheck("echo \"one&two\" & echo VS=%VSCMD_VER%= & echo \"Q=%VSCMD_VER%\" & echo \"100%\" & echo bang! & echo caret^^ & " +
        "echo \"bang!\" & echo \"q^^\" & exit 5",
        () => /"one&two"[\s\S]*VS=\d+\.\d+[\s\S]*"Q=\d+\.\d+[\s\S]*"100%"[\s\S]*bang![\s\S]*caret\^[\s\S]*"bang!"[\s\S]*"q\^\^"/u)],
      [TerminalShellKind.PowerShell, new ShellCheck("Write-Output \"one&two VS=$env:VSCMD_VER=\"; exit 5", () => /one&two VS=\d+\.\d+/u)],
      [TerminalShellKind.Wsl, new ShellCheck("echo \"one&two\"; echo \"WSL=$WSL_DISTRO_NAME=\"; exit 5", (t: Shell) => new RegExp(`one&two[\\s\\S]*WSL=${t.name}=`, "u"))]
    ]);

    await test.annotate(`Visual Studio installations and versions: ${listed.join(", ") || "none"}.`);
    await test.annotate(`Developer and WSL shells run: ${shells.map(t => t.id).join(", ") || "none"}.`);
    if (process.env["GITHUB_ACTIONS"] === "true")
      assert.ok(listed.length > 0, "GitHub's Windows runner images have Visual Studio Build Tools, but vswhere lists no installation.");
    assert.deepEqual(installations.map(t => t.instanceId), listed.map(t => t.split(" ")[0]));
    if (listed.length > 0)
      assert.ok(shells.some(t => t.kind === TerminalShellKind.CommandPrompt) && shells.some(t => t.kind === TerminalShellKind.PowerShell),
        "vswhere lists a Visual Studio installation, but no developer shell is listed.");
    test.skip(shells.length === 0, "This computer has no Visual Studio developer shell and no WSL distribution to run.");
    for (const shell of shells) {
      const check: ShellCheck | undefined = checks.get(shell.kind);
      assert.ok(!Object.isUndefined(check), `${shell.id} is a ${shell.kind} shell, which this test has no check for.`);
      const { output, exitCode }: OneShotRun = await OneShotRuns.runAsync(context, environment, shell, check.command);

      assert.match(output, check.expected(shell), `${shell.id}: ${output}`);
      assert.equal(exitCode, 5, `${shell.id}: ${output}`);
    }
  });
});
