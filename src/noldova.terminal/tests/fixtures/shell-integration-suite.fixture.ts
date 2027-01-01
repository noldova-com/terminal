/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess, type SpawnSyncReturns } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { ShellClients } from "@noldova/desktop.protocol";
import { RequestContext, type IMethodHandler, type ProcessRequest } from "@noldova/desktop.runtime";
import { FakeModuleLog, FakeModuleSettings } from "@noldova/desktop.runtime/testing";
import type { JsonValue } from "@noldova/context.json";
import { TerminalAttachment, TerminalCommandAdded, TerminalCompletion, TerminalCwd, type TerminalExit, TerminalExited, TerminalFolderChanged, TerminalMissingCommands, TerminalOutput, TerminalReference, TerminalShellKind, TerminalShells } from "@noldova/terminal.protocol";
import { afterAll, afterEach, beforeAll, beforeEach, describe, it, vi, type TestContext } from "vitest";

import { RuntimePart } from "../../src/api/index.ts";
import { Shell } from "../../src/models/shell.ts";
import type { ShellLaunch } from "../../src/models/shell-launch.ts";
import { Resources } from "../../src/resources.ts";
import { CommandRunner } from "../../src/services/command-runner.ts";
import { FileSystemWriter } from "../../src/services/file-system-writer.ts";
import { FileSystemReader } from "../../src/services/file-system.reader.ts";
import { FolderAccess } from "../../src/services/folder-access.ts";
import { ShellIntegration } from "../../src/services/shell-integration.ts";
import { ShellLocator } from "../../src/services/shell-locator.ts";
import { FakeRuntimePartContext } from "./fake-runtime-part-context.fixture.ts";
import { OwnFolder } from "./own-folder.fixture.ts";
import { PrivateFolder } from "./private-folder.fixture.ts";
import { SupervisedTerminals } from "./supervised-terminals.fixture.ts";

const WAIT_MS: number = 20_000;
const SHELL_COLD_START_MS: number = 55_000;
const TEXT_POLL_MS: number = 100;
const OPTIONS_WAIT_MS: number = 10_000;
const OPTIONS_POLL_MS: number = 10;
const OUTPUT_TAIL: number = 1_500;
const QUIET_MS: number = 1_000;
const WORK_FOLDER: string = "work-folder";
const READY_FILE: string = "noldovaready";
const C1_FOLDER: string = "c1-\u009c-folder";
const MOVED_FOLDER: string = process.platform === "win32" ? "it's ‘q’ 日本 Док $x [1]" : "it's \"q\" 日本 Док $x [1] \\ `y`";
const POWERSHELL_MOVED_FOLDER: string = MOVED_FOLDER.replace(" \\", String.empty);
const ESCAPED_FOLDER: string = process.platform === "win32" ? "escaped-;-folder" : "escaped-;-\\-\t-folder";
const SCRIPT_FOLDER: string = "gone \u0219\u0434 '$(echo ran-a)' \"`echo ran-b`\" $(echo ran-c) %s \\a \u0007 ;exit";
const CMD_FOLDER: string = "gone \u0219\u0434 & echo ran-d | echo ran-e %PATH% !PATH! ^& echo ran-f (x) <y> \"z\" ;exit";
const NOTE_STYLE: RegExp = /^\u001b\[(?:2;3|3;2)m/u;
const STYLES: RegExp = /\u001b\[[\d;]*m/gu;
const BRACKETED_PASTE_ON: string = "\u001b[?2004h";
const BRACKETED_PASTE_OFF: string = "\u001b[?2004l";
const MARK: RegExp = /\u001b\]6973;([A-Z]);([\da-f]{32})(?:;([^\u0007]*))?\u0007/gu;
const START_TEMP: RegExp = /\[([A-Za-z]:\\[^\]\r\n]*)\]/u;
const PRINTED_TEMP: RegExp = /<tmp=([A-Za-z]:\\[^>\r\n]*)>/u;
const POSIX_SHELL_IDS: readonly string[] = ["bash", "git-bash", "zsh"];
const POWERSHELL_IDS: readonly string[] = ["pwsh", "powershell"];
const PLAIN_SHELL_IDS: readonly string[] = ["cmd"];
const UNOFFERED_SHELL_IDS: readonly string[] = ["sh"];
const PASTE_SHELL_IDS: readonly string[] = ["cmd", "git-bash"];
const FISH_IDS: readonly string[] = ["fish"];
const SHELL_FILES: Map<string, string> = new Map<string, string>();
const REDRAW_BINDINGS: ReadonlyMap<string, string> = new Map<string, string>([
  ["bash", "bind '\"\\C-g\": redraw-current-line'"],
  ["git-bash", "bind '\"\\C-g\": redraw-current-line'"],
  ["zsh", "bindkey '^G' reset-prompt"],
  ["pwsh", "Set-PSReadLineKeyHandler -Chord Ctrl+g -ScriptBlock { [Microsoft.PowerShell.PSConsoleReadLine]::InvokePrompt() }"],
  ["powershell", "Set-PSReadLineKeyHandler -Chord Ctrl+g -ScriptBlock { [Microsoft.PowerShell.PSConsoleReadLine]::InvokePrompt() }"]
]);
const TEST_NONCE: string = "0123456789abcdef0123456789abcdef";
const COMPLETED_NAMES: readonly string[] = ["a b", "it's", ...(process.platform === "win32" ? [] : ["say \"hi\""]), "d$x", "t`x", "e[1]", "f&g", "~root"];
let terminals: SupervisedTerminals;
const BASH_STARTUP: string = "export NOLDOVA_TEST_STARTUP=ran\nset -a\nPROMPT_COMMAND=(: :)\ntrap - DEBUG\nprintf '%s.%s' \"${BASH_VERSINFO[0]}\" \"${BASH_VERSINFO[1]}\" > ~/bash-version\n";
const FISH_STARTUP: string = "set -gx NOLDOVA_TEST_STARTUP ran\nfunction fish_prompt; echo -n \"[st-$status]> \"; end\n" +
  "function fish_right_prompt; echo -n \"[rt-$status]\"; end\n";
const DATA_FOLDERS: string = "/usr/share";
const ZSH_STARTUP: string = "export NOLDOVA_TEST_STARTUP=ran\nset -a\nprecmd_functions=()\npreexec_functions=()\n";
const SYSTEM_ZSHRC: string = "HISTFILE=${ZDOTDIR:-$HOME}/.zsh_history\n";
const HISTORY_FILE: string = "${HISTFILE-unset}";
const ARROW_UP: string = "\u001b[A";
const END_OF_INPUT: string = "\u0004";
const NONCE_SEARCH: string = "& (Get-Process -Id $PID).Path -NoProfile -NonInteractive -Command { " +
  `foreach ($folder in Get-ChildItem -LiteralPath '${tmpdir().replaceAll("'", "''")}' -Directory -Filter 'noldova-terminal-*') { ` +
  "\"[searched-$($folder.Name)]\"; foreach ($file in Get-ChildItem -LiteralPath $folder.FullName -File -Filter 'nonce-*') { " +
  "\"[found-$([System.IO.File]::ReadAllText($file.FullName).Trim())]\" } } }\n";
const PROFILE_RUN_VARIABLE: string = "NOLDOVA_TEST_PROFILE_RUN";
const PROFILE_TIMES_FILE: string = "profile-times.log";
const PROFILE_RUNS_FILE: string = "profile-runs";
const PROFILE_RUN: string = `${process.pid}-${randomUUID()}`;
const PROFILE_GUARD: RegExp = new RegExp(`^if \\(\\$env:${PROFILE_RUN_VARIABLE} -ne '(\\d+)-[\\da-f-]{36}'\\) \\{ return \\}\\n`, "u");
const POLICY_PROFILE: string = "$NoldovaProfileRuns = @('all')\n";
const BOUND_PROFILE: string = "Set-PSReadLineKeyHandler -Key F12 -Function BeginningOfLine\n";
const PROFILE_TIMES_VARIABLE: string = "NOLDOVA_TEST_PROFILE_TIMES";
const PROFILES: readonly string[] = [
  `${profileTime("first")}${NONCE_SEARCH}${profileTime("searched")}$NoldovaProfileRuns = @('all')\nthrow 'The first profile failed.'\n`,
  `${profileTime("second")}$NoldovaProfileRuns += 'host'\nfunction Get-NoldovaProfileRuns { $NoldovaProfileRuns -join ',' }\n${profileTime("ended")}`
];

/** A person's startup file that an interrupt meets, and the command that shows the shell still works. */
class InterruptedStart {
  public readonly command: string;
  private readonly print: string;
  private readonly works: Readonly<Record<string, string>>;

  public constructor(command: string, print: string, works: Readonly<Record<string, string>>) {
    this.command = command;
    this.print = print;
    this.works = works;
  }

  public format(work: string): string {
    return `${this.print} '[file-began]'\n${this.works[work] ?? String.empty}\n${this.print} '[file-ended]'\n`;
  }
}

/** When the terminal showed an interrupt and when the person's file ended, counted from the typed key, so a failed test tells a lost interrupt from a late one. */
class InterruptTimes {
  private static readonly signs: readonly string[] = ["^C", "[file-ended]"];
  private readonly typedAt: number = Date.now();
  private readonly shown: Map<string, number> = new Map<string, number>();

  public follow(text: string): void {
    for (const sign of InterruptTimes.signs.filter(t => !this.shown.has(t) && text.includes(t)))
      this.shown.set(sign, Date.now() - this.typedAt);
  }

  /** Called as the prompt comes. */
  public describe(text: string): string {
    const signs: readonly string[] = InterruptTimes.signs.map(t => `${t} ${this.shown.has(t) ? `after ${String(this.shown.get(t))} ms` : "never"}`);
    return `The key was typed at ${new Date(this.typedAt).toISOString()}. Shown since then: ${signs.join(", ")}, the prompt after ${Date.now() - this.typedAt} ms. ` +
      `From the file's start: ${JSON.stringify(text.slice(Math.max(0, text.indexOf("[file-began]"))).slice(0, OUTPUT_TAIL))}`;
  }
}

/** Each work ends by itself long before the test's wait does, so a shell that takes no interrupt still shows it. */
const POSIX_START: InterruptedStart = new InterruptedStart("echo \"[alive-$((1+1))]\"", "echo", { program: "sleep 8", loop: "while [ $SECONDS -lt 8 ]; do :; done" });
const FISH_START: InterruptedStart = new InterruptedStart("echo \"[alive-\"(math 1+1)\"]\"", "echo",
  { program: "sleep 8", loop: "set -l end (math (date +%s) + 8); while test (date +%s) -lt $end; end" });
/**
 * PowerShell can go on in the file once the interrupt has ended its program, so the file itself ends when the program ran too short.
 * The loop runs no command: as each command ends, PowerShell 7 drops an interrupt that comes in that moment, and a loop of commands meets it now and then (#699).
 * A loop no interrupt ended prints whether the key came as input, for the failed test's message; if that fails, the file still goes on to its end.
 */
const POWERSHELL_START: InterruptedStart = new InterruptedStart("\"[alive-$(1+1)]\"", "Write-Host", {
  program: `$due = (Get-Date).AddSeconds(7); ${process.platform === "win32" ? "ping.exe -n 9 127.0.0.1 | Out-Null" : "sleep 8"}; if ((Get-Date) -lt $due) { return }`,
  loop: "$end = [DateTime]::UtcNow.AddSeconds(8); while ([DateTime]::UtcNow -lt $end) { }; " +
    "try { Write-Host \"[Ctrl+C is input: $([Console]::TreatControlCAsInput), keys wait: $([Console]::KeyAvailable)]\" } catch { }"
});
/** When the interrupt comes, what the terminal has printed then, and what the person's file runs. */
const INTERRUPTED_STARTS: readonly (readonly [string, string, string])[] = [
  ["right after it opens", String.empty, "none"], ["when its integration has loaded", "]6973;L", "none"], ["of a program its startup file runs", "[file-began]", "program"],
  ["of a loop in its startup file", "[file-began]", "loop"], ["when its startup file has ended", "[file-ended]", "none"]
];
/** What these tests write as a PowerShell profile. A run that was cut off leaves its profile behind, and the next run knows it by this text. */
const WRITTEN_PROFILES: readonly string[] = [...PROFILES, POLICY_PROFILE, BOUND_PROFILE, ...INTERRUPTED_STARTS.map(([, , work]) => POWERSHELL_START.format(work))];

class ShellMarkView {
  public readonly kind: string;
  public readonly nonce: string;
  public readonly value: string | null;

  public constructor(kind: string, nonce: string, value: string | null) {
    this.kind = kind;
    this.nonce = nonce;
    this.value = value;
  }
}

class WrittenProfile {
  public readonly profile: string;
  public readonly content: string;

  public constructor(profile: string, content: string) {
    this.profile = profile;
    this.content = content;
  }
}

class ZshHistoryCase {
  public readonly description: string;
  public readonly expected: string;
  public readonly files: ReadonlyMap<string, string>;
  public readonly folder: string | null;

  public constructor(description: string, expected: string, files: readonly (readonly [string, string])[] = [], folder: string | null = null) {
    this.description = description;
    this.expected = expected;
    this.files = new Map<string, string>(files);
    this.folder = folder;
  }
}

class RuntimeFixture {
  public readonly context: FakeRuntimePartContext = new FakeRuntimePartContext();
  public readonly part: RuntimePart = new RuntimePart();

  public constructor() {
    this.context.answer("startPseudoTerminalAsync", t => terminals.startAsync(t));
  }

  public async endAsync(): Promise<void> {
    try {
      await this.part.deactivateAsync();
    }
    finally {
      await this.context.endAsync();
    }
  }

  public text(sessionId: string): string {
    return (this.context.events.get("terminal.output")?.published ?? [])
      .map(t => TerminalOutput.fromJson(t))
      .filter(t => t.sessionId === sessionId)
      .map(t => t.data)
      .join(String.empty);
  }

  public cwds(sessionId: string): readonly string[] {
    return (this.context.events.get("terminal.cwdChanged")?.published ?? [])
      .map(t => TerminalCwd.fromJson(t))
      .filter(t => t.sessionId === sessionId)
      .map(t => t.cwd);
  }

  public async assertCwdAsync(sessionId: string): Promise<void> {
    const cwds: readonly string[] = this.cwds(sessionId);
    assert.ok(cwds.length === 1 && cwds[0]?.endsWith(WORK_FOLDER) === true, `The working folders sent were ${JSON.stringify(cwds)}.`);
    const attachment: TerminalAttachment = TerminalAttachment.fromJson(await this.callAsync("terminal.attach", { sessionId, paneId: "p1" }));
    assert.equal(attachment.cwd, cwds[0]);
  }

  public commandsAdded(sessionId: string): readonly string[] {
    return (this.context.events.get("terminal.commandAdded")?.published ?? [])
      .map(t => TerminalCommandAdded.fromJson(t))
      .filter(t => t.sessionId === sessionId)
      .map(t => t.command);
  }

  public printed(sessionId: string): number {
    return (this.context.events.get("terminal.outputPrinted")?.published ?? []).filter(t => TerminalReference.fromJson(t).sessionId === sessionId).length;
  }

  public marks(sessionId: string): readonly ShellMarkView[] {
    return [...this.text(sessionId).matchAll(MARK)].map(t => new ShellMarkView(t[1] ?? String.empty, t[2] ?? String.empty, t[3] ?? null));
  }

  public kinds(sessionId: string): string {
    return this.marks(sessionId).map(t => t.kind).join(String.empty);
  }

  public async callAsync(method: string, payload: JsonValue): Promise<JsonValue> {
    const handler: IMethodHandler | undefined = this.context.methods.get(method);
    assert.ok(!Object.isUndefined(handler), `The part has no method ${method}.`);
    return handler.handleAsync(new RequestContext(ShellClients.mainProcess, payload, new AbortController().signal, 1, 1));
  }

  public async shellIdsAsync(): Promise<readonly string[]> {
    return TerminalShells.fromJson(await this.callAsync("terminal.shells", null)).shells.map(t => t.id);
  }

  public async openAsync(shellId: string, folder: string): Promise<string> {
    return TerminalReference.fromJson(await this.callAsync("terminal.open", { shellId, folder, size: { cols: 400, rows: 30 }, storedLimit: 104_857_600 })).sessionId;
  }

  public async typeAsync(sessionId: string, data: string): Promise<void> {
    await this.callAsync("terminal.input", { sessionId, data });
  }

  public async pasteAsync(sessionId: string, text: string): Promise<boolean> {
    const output: string = this.text(sessionId);
    const data: string = text.replace(/\r?\n/gu, "\r");
    const isBracketed: boolean = output.lastIndexOf(BRACKETED_PASTE_ON) > output.lastIndexOf(BRACKETED_PASTE_OFF);
    await this.typeAsync(sessionId, isBracketed ? `\u001b[200~${data}\u001b[201~` : data);
    return isBracketed;
  }

  public async waitForPasteReadyAsync(sessionId: string, marked: number): Promise<void> {
    if (marked >= 0)
      await this.waitForPromptAsync(sessionId, marked, "No new prompt mark arrived.");
    await this.waitForQuietAsync(sessionId);
  }

  public exitOf(sessionId: string): TerminalExit | null {
    return (this.context.events.get("terminal.exited")?.published ?? [])
      .map(t => TerminalExited.fromJson(t))
      .find(t => t.sessionId === sessionId)?.exit ?? null;
  }

  public async waitForAsync(sessionId: string, check: (text: string) => boolean, description: string, timeoutMilliseconds: number = WAIT_MS): Promise<void> {
    const exit: TerminalExit | null = await vi.waitFor(() => {
      const text: string = this.text(sessionId);
      if (check(text))
        return null;
      const ended: TerminalExit | null = this.exitOf(sessionId);
      assert.ok(!Object.isNull(ended), `${description} Marks: ${this.kinds(sessionId)}. Output ends with: ${JSON.stringify(text.slice(-OUTPUT_TAIL))}`);
      return ended;
    }, { timeout: timeoutMilliseconds, interval: TEXT_POLL_MS });
    if (!Object.isNull(exit))
      assert.fail(`${description} The shell ended first, by ${exit.endedBy} with exit code ${String(exit.exitCode)}. Marks: ${this.kinds(sessionId)}. ` +
        `Output ends with: ${JSON.stringify(this.text(sessionId).slice(-OUTPUT_TAIL))}`);
  }

  public async waitForCompletionsAsync(sessionId: string, isPowerShell: boolean): Promise<void> {
    const line: string = `${isPowerShell ? "Get-Item -Path " : "printf '[%s]\\n' "}${READY_FILE.slice(0, -1)}`;
    await vi.waitFor(async () => {
      const labels: readonly string[] = (await this.completeAsync(sessionId, line)).items.map(t => t.label);
      assert.deepEqual(labels, [READY_FILE], `${JSON.stringify(line)} did not complete ${READY_FILE}, so a folder read may still be running.`);
    }, { timeout: WAIT_MS, interval: TEXT_POLL_MS });
  }

  public async completeAsync(sessionId: string, line: string): Promise<TerminalCompletion> {
    return vi.waitFor(async () => {
      const completion: TerminalCompletion = TerminalCompletion.fromJson(await this.callAsync("terminal.complete", { sessionId, line, cursor: line.length }));
      assert.ok(completion.items.length > 0, `${JSON.stringify(line)} completed nothing, so its folder read may have run past its limit.`);
      return completion;
    }, { timeout: WAIT_MS, interval: TEXT_POLL_MS });
  }

  public async completeWholeAsync(sessionId: string, line: string): Promise<TerminalCompletion> {
    const answer: TerminalCompletion | Error = await vi.waitFor(async () => {
      const completion: TerminalCompletion | Error = await this.callAsync("terminal.complete", { sessionId, line, cursor: line.length })
        .then(t => TerminalCompletion.fromJson(t))
        .catch((error: unknown) => error instanceof Error ? error : new Error(String(error)));
      assert.ok(completion instanceof Error || !completion.isCutShort, `The completion of ${JSON.stringify(line)} was cut short.`);
      return completion;
    }, { timeout: WAIT_MS, interval: TEXT_POLL_MS });
    if (answer instanceof Error)
      throw answer;
    return answer;
  }

  public async waitForPromptAsync(sessionId: string, marked: number, description: string): Promise<void> {
    await this.waitForAsync(sessionId, () => this.kinds(sessionId).length > marked && this.kinds(sessionId).endsWith("B"), description);
  }

  public async waitForQuietAsync(sessionId: string): Promise<void> {
    let length: number = -1;
    let since: number = 0;
    await vi.waitFor(() => {
      const current: number = this.text(sessionId).length;
      if (current !== length) {
        length = current;
        since = Date.now();
      }
      assert.ok(Date.now() - since >= QUIET_MS, "The shell's output did not settle.");
    }, { timeout: WAIT_MS, interval: TEXT_POLL_MS });
  }
}

class SuiteSteps {
  public static assertMarks(marks: readonly ShellMarkView[], exitCode: string): void {
    const nonces: ReadonlySet<string> = new Set(marks.map(t => t.nonce));
    const kinds: string = marks.map(t => t.kind).join(String.empty);
    const end: number = kinds.indexOf("D");
    const cwd: string | null | undefined = marks.slice(0, end).findLast(t => t.kind === "P")?.value;

    assert.equal(nonces.size, 1, "The marks carry more than one nonce.");
    assert.match(kinds, /^LP{0,6}AB.*C.*PD/u);
    assert.equal(marks[end]?.value, exitCode);
    assert.ok(cwd?.startsWith("Cwd=") === true && cwd.endsWith(WORK_FOLDER), `The working folder mark was ${String(cwd)}.`);
  }

  public static async nonceFilesAsync(nonce: string): Promise<readonly string[]> {
    const found: string[] = [];
    for (const folder of (await readdir(tmpdir(), { withFileTypes: true })).filter(t => t.isDirectory() && t.name.startsWith("noldova-terminal-"))) {
      const names: readonly string[] = await readdir(join(tmpdir(), folder.name)).catch((): string[] => []);
      for (const name of names.filter(t => t.startsWith("nonce-")))
        if ((await readFile(join(tmpdir(), folder.name, name), "utf8").catch(() => String.empty)).trim() === nonce)
          found.push(join(folder.name, name));
    }
    return found;
  }

  public static describeProgramLookups(lookups: readonly ProcessRequest[]): string {
    if (lookups.length === 0)
      return "whoami was missing, and no lookup ran.";
    const systemFolder: string = join(process.env["SystemRoot"] ?? String.empty, "System32").toLowerCase();
    return lookups
      .map((lookup, index) => {
        const path: string = lookup.environment["PATH"] ?? String.empty;
        const extensions: string = lookup.environment["PATHEXT"] ?? String.empty;
        const folders: readonly string[] = path.split(";").filter(t => t !== String.empty);
        const hasSystemFolder: boolean = folders.some(t => t.replace(/[\\/]+$/u, String.empty).toLowerCase() === systemFolder);
        const hasExe: boolean = extensions.split(";").some(t => t.toUpperCase() === ".EXE");
        const replaced: ReadonlySet<string> = new Set(Object.keys(lookup.environment).map(t => t.toUpperCase()));
        const again: SpawnSyncReturns<string> = spawnSync(lookup.program, ["-NoProfile", "-NonInteractive", "-Command",
          "@(Get-Command -Name 'whoami*' -CommandType Application).Name -join ','"], { encoding: "utf8", timeout: WAIT_MS, windowsHide: true,
          env: { ...Object.fromEntries(Object.entries(process.env).filter(([t]) => !replaced.has(t.toUpperCase()))), ...lookup.environment } });
        const cause: string = !hasSystemFolder
          ? `its PATH, of ${folders.length} folders${folders.some(t => t.includes("%")) ? " with an unexpanded %" : String.empty}, had no ${systemFolder}`
          : !hasExe
            ? `its PATHEXT, ${JSON.stringify(extensions)}, had no .EXE`
            : "its PATH and PATHEXT held them, so its program search ended early";
        return `Lookup ${index + 1} of ${lookups.length}: ${cause}. The same search run again with its PATH and PATHEXT found ` +
          `${JSON.stringify((again.stdout ?? String.empty).trim())}, status ${again.status}, errors ${JSON.stringify((again.stderr ?? String.empty)
            .trim()
            .slice(0, OUTPUT_TAIL))}` +
          `${Object.isUndefined(again.error) ? String.empty : `, and it could not run: ${again.error.message}`}.`;
      })
      .join(" ");
  }

  public static async withProfilesAsync(context: TestContext, shellId: string, texts: readonly string[], check: (profiles: readonly string[]) => Promise<void>): Promise<void> {
    assert.ok(texts.every(t => WRITTEN_PROFILES.includes(t)), "The next run wouldn't know this profile as one of these tests, so it belongs in WRITTEN_PROFILES.");
    const result: SpawnSyncReturns<string> = spawnSync(executableOf(shellId), ["-NoProfile", "-NonInteractive", "-Command",
      "$PROFILE.CurrentUserAllHosts; $PROFILE.CurrentUserCurrentHost"], { encoding: "utf8", timeout: WAIT_MS, windowsHide: true });
    assert.equal(result.status, 0, `Reading ${shellId}'s profiles failed: ${result.stderr}`);
    const profiles: readonly string[] = result.stdout.split(/\r?\n/u).filter(t => t !== String.empty);
    const written: WrittenProfile[] = [];
    try {
      for (const [index, text] of texts.entries()) {
        const profile: string = profiles[index] ?? String.empty;
        const content: string = `if ($env:${PROFILE_RUN_VARIABLE} -ne '${PROFILE_RUN}') { return }\n${text}`;
        await mkdir(dirname(profile), { recursive: true });
        const isNew: boolean = await writeFile(profile, content, { encoding: "utf8", flag: "wx" }).then(() => true, (error: unknown) => {
          if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
            throw error;
          return false;
        });
        if (!isNew) {
          const isEnded: boolean = isEndedRunProfile(await readFile(profile, "utf8").catch(() => String.empty));
          assert.ok(isEnded || Object.isUndefined(process.env["CI"]), `${shellId} already has ${profile}; move it aside.`);
          context.skip(!isEnded, `${shellId} already has ${profile}.`);
          await vi.waitFor(() => writeFile(profile, content, "utf8"), { timeout: WAIT_MS, interval: TEXT_POLL_MS });
        }
        written.push(new WrittenProfile(profile, content));
      }
      await check(written.map(t => t.profile));
    }
    finally {
      for (const { profile, content } of written)
        if (await readFile(profile, "utf8").catch(() => String.empty) === content)
          await vi.waitFor(() => rm(profile, { force: true }), { timeout: WAIT_MS, interval: TEXT_POLL_MS });
    }
  }

  public static async holdAsync(file: string): Promise<void> {
    const reader: ChildProcess = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "$file = [System.IO.File]::Open($env:NOLDOVA_TEST_HELD, 'Open', 'Read', 'Read'); '[held]'; Start-Sleep -Milliseconds 1500; $file.Close()"],
      { env: { ...process.env, NOLDOVA_TEST_HELD: file }, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    const held: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    let output: string = String.empty;
    reader.stdout?.on("data", (data: Buffer) => {
      output += data.toString();
      if (output.includes("[held]"))
        held.resolve();
    });
    reader.once("exit", () => held.reject(new Error(`The other PowerShell ended before it opened the profile: ${output}`)));
    await held.promise;
  }
}

export function defineShellIntegrationTests(covered: readonly string[]): void {
  beforeAll(async () => {
    terminals = await SupervisedTerminals.createAsync();
  });

  afterAll(async () => {
    await terminals.endAsync();
  });

  describe("shell integration with real shells", () => defineRealShellTests(covered));
  if (covered.includes("zsh"))
    describe("zsh's history file", defineZshHistoryTests);
  if (covered.includes(process.platform === "win32" ? "powershell" : "bash"))
    describe("a shell's nonce file", defineNonceFileTests);
  if (covered.includes("pwsh"))
    describe("the Store install of PowerShell 7", defineStoreInstallTests);
  const policyShells: readonly string[] = POWERSHELL_IDS.filter(t => covered.includes(t));
  if (policyShells.length > 0)
    describe("a PowerShell under the Restricted execution policy", () => defineRestrictedPolicyTests(policyShells));
  if (covered.includes("powershell"))
    describe("a PowerShell profile another PowerShell is reading", defineReadProfileTests);
}

function defineRealShellTests(covered: readonly string[]): void {
  const posixShells: readonly string[] = POSIX_SHELL_IDS.filter(t => covered.includes(t));
  const powerShells: readonly string[] = POWERSHELL_IDS.filter(t => covered.includes(t));
  const plainShells: readonly string[] = PLAIN_SHELL_IDS.filter(t => covered.includes(t));
  const fishShells: readonly string[] = FISH_IDS.filter(t => covered.includes(t));
  const fixture: RuntimeFixture = new RuntimeFixture();
  let folder: string = String.empty;
  let workFolder: string = String.empty;
  let home: string = String.empty;
  let shellIds: readonly string[] = [];
  let warmings: ReadonlyMap<string, Promise<void>> = new Map<string, Promise<void>>();

  async function openWithProfilesAsync(shellId: string): Promise<string> {
    const times: string = join(folder, PROFILE_TIMES_FILE);
    await writeFile(times, String.empty, "utf8");
    const opened: string = new Date().toISOString();
    const sessionId: string = await fixture.openAsync(shellId, workFolder);
    try {
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
    }
    catch (error: unknown) {
      if (!(error instanceof Error))
        throw error;
      const written: string = (await readFile(times, "utf8").catch(() => String.empty)).trim().replaceAll(/\r?\n/gu, ", ");
      assert.fail(`${error.message} The terminal opened at ${opened}, and its profiles wrote: ${written === String.empty ? "nothing" : written}.`);
    }
    return sessionId;
  }

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "noldova-terminal-integration-"));
    home = join(folder, "home");
    workFolder = join(folder, WORK_FOLDER);
    await mkdir(home);
    await mkdir(workFolder);
    await writeFile(join(workFolder, READY_FILE), String.empty, "utf8");
    await writeFile(join(home, ".bashrc"), BASH_STARTUP, "utf8");
    await writeFile(join(home, ".bash_profile"), ". ~/.bashrc\n", "utf8");
    await writeFile(join(home, ".zshrc"), ZSH_STARTUP, "utf8");
    await mkdir(join(home, ".config", "fish"), { recursive: true });
    await writeFile(join(home, ".config", "fish", "config.fish"), FISH_STARTUP, "utf8");
    await writeFile(join(home, ".profile"), `echo ran >> "$HOME/${PROFILE_RUNS_FILE}"\n`, "utf8");
    vi.stubEnv("HOME", home);
    vi.stubEnv("ZDOTDIR", undefined);
    vi.stubEnv("XDG_CONFIG_HOME", undefined);
    vi.stubEnv("XDG_DATA_DIRS", DATA_FOLDERS);
    vi.stubEnv(PROFILE_RUN_VARIABLE, PROFILE_RUN);
    vi.stubEnv(PROFILE_TIMES_VARIABLE, join(folder, PROFILE_TIMES_FILE));
    vi.stubEnv("PSExecutionPolicyPreference", "RemoteSigned");
    vi.stubEnv("NO_COLOR", undefined);
    await fixture.part.activateAsync(fixture.context);
    shellIds = await fixture.shellIdsAsync();
    const located: readonly Shell[] = await new ShellLocator(process.platform, process.arch, process.env, null, new FileSystemReader(),
      new CommandRunner(fixture.context), new FakeModuleLog())
      .locateAsync();
    for (const shell of located)
      SHELL_FILES.set(shell.id, shell.file);
    warmings = new Map(powerShells.filter(t => shellIds.includes(t)).map(t => [t, warmModuleCacheAsync(t)]));
    for (const warming of warmings.values())
      void warming.catch(() => undefined);
  });

  afterAll(async () => {
    await Promise.allSettled(warmings.values());
    await fixture.part.deactivateAsync();
    await fixture.context.endAsync();
    vi.unstubAllEnvs();
    await rm(folder, { force: true, recursive: true });
  });

  /**
   * Runs a command after an interrupt. After the interrupt, it sends Enter and waits for a new marked prompt before typing the command.
   */
  async function runAfterInterruptAsync(sessionId: string, start: InterruptedStart): Promise<void> {
    await fixture.waitForQuietAsync(sessionId);
    const countPrompts = (): number => fixture.kinds(sessionId).split("B").length;
    const prompts: number = countPrompts();
    await fixture.typeAsync(sessionId, "\r");
    await fixture.waitForAsync(sessionId, () => countPrompts() > prompts && fixture.kinds(sessionId).endsWith("B"), "Enter brought no marked prompt.");
    await fixture.typeAsync(sessionId, `${start.command}\r`);
    await fixture.waitForAsync(sessionId, t => t.includes("[alive-2]") && /D.*B$/u.test(fixture.kinds(sessionId)), "The shell did not mark a command.");
  }

  async function withStartupAsync(context: TestContext, shellId: string, text: string, check: () => Promise<void>): Promise<void> {
    if (powerShells.includes(shellId))
      return SuiteSteps.withProfilesAsync(context, shellId, [text], check);
    const file: string = join(home, ...fishShells.includes(shellId) ? [".config", "fish", "config.fish"] : [shellId === "zsh" ? ".zshrc" : ".bashrc"]);
    const kept: string = await readFile(file, "utf8");
    await writeFile(file, text, "utf8");
    try {
      await check();
    }
    finally {
      await writeFile(file, kept, "utf8");
    }
  }

  for (const shellId of [...posixShells, ...powerShells, ...fishShells])
    for (const [moment, sign, work] of INTERRUPTED_STARTS)
      it(`[${shellId}] marks ${shellId}'s prompts and commands after an interrupt ${moment}`, async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        const start: InterruptedStart = powerShells.includes(shellId) ? POWERSHELL_START : fishShells.includes(shellId) ? FISH_START : POSIX_START;
        await withStartupAsync(context, shellId, start.format(work), async () => {
          const sessionId: string = await fixture.openAsync(shellId, workFolder);
          await vi.waitFor(() => assert.ok(fixture.text(sessionId).includes(sign), `${JSON.stringify(sign)} did not come.`),
            { timeout: SHELL_COLD_START_MS, interval: OPTIONS_POLL_MS });

          const times: InterruptTimes = new InterruptTimes();
          await fixture.typeAsync(sessionId, "\u0003");

          await fixture.waitForAsync(sessionId, t => {
            times.follow(t);
            return fixture.kinds(sessionId).includes("B");
          }, "The prompt has no marks.", SHELL_COLD_START_MS);
          const described: string = times.describe(fixture.text(sessionId));
          await runAfterInterruptAsync(sessionId, start);
          if (work !== "none")
            assert.ok(!fixture.text(sessionId).includes("[file-ended]"), `The interrupt did not end what the person's file ran. ${described}`);
          await fixture.callAsync("terminal.close", { sessionId });
        });
      });

  for (const shellId of fishShells)
    it(`[${shellId}] marks the next prompt after two interrupts at once, which may take the first prompt's marks`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      await withStartupAsync(context, shellId, FISH_START.format("program"), async () => {
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, t => t.includes("[file-began]"), "The person's file did not run.", SHELL_COLD_START_MS);

        await fixture.typeAsync(sessionId, "\u0003\u0003");

        await fixture.waitForAsync(sessionId, t => t.lastIndexOf(BRACKETED_PASTE_ON) > t.lastIndexOf("[file-began]"), "The shell reads no line.", SHELL_COLD_START_MS);
        await runAfterInterruptAsync(sessionId, FISH_START);
        assert.ok(!fixture.text(sessionId).includes("[file-ended]"), "The interrupts did not end what the person's file ran.");
        await fixture.callAsync("terminal.close", { sessionId });
      });
    });

  for (const shellId of posixShells)
    it(`[${shellId}] keeps the interrupt handler of the person's file in ${shellId}, and leaves none of its own`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      for (const [text, handlers] of [["trap 'echo theirs' INT\n", 1], [String.empty, 0]] as const)
        await withStartupAsync(context, shellId, text, async () => {
          const sessionId: string = await fixture.openAsync(shellId, workFolder);
          await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

          await fixture.typeAsync(sessionId, "trap > traps; echo \"[handlers-$(grep -c INT traps)-$(grep -c 'echo theirs' traps)]\"\r");

          await fixture.waitForAsync(sessionId, t => t.includes(`[handlers-${handlers}-${handlers}]`), "The shell's interrupt handlers are others.");
          await fixture.callAsync("terminal.close", { sessionId });
        });
    });

  if (powerShells.includes("pwsh"))
    it("starts a pwsh on macOS after sh's login files ran once, and keeps pwsh's login check variable from pwsh and its commands", async context => {
      context.skip(process.platform !== "darwin" || !shellIds.includes("pwsh"), "pwsh starts through sh's login on macOS alone.");
      await writeFile(join(home, PROFILE_RUNS_FILE), String.empty, "utf8");
      const sessionId: string = await fixture.openAsync("pwsh", workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

      await fixture.typeAsync(sessionId, `"[login-$(@(Get-Content ~/${PROFILE_RUNS_FILE}).Count)-$($null -eq $env:__PWSH_LOGIN_CHECKED)-` +
        "$(sh -c 'echo ${__PWSH_LOGIN_CHECKED-unset}')]\"\r");

      await fixture.waitForAsync(sessionId, t => t.includes("[login-1-True-unset]"), "pwsh did not print one login run and no login check variable.");
    });

  for (const shellId of [...posixShells, ...powerShells])
    it(`[${shellId}] fails a wait at once when ${shellId} ends first, naming how it ended`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      await fixture.typeAsync(sessionId, "exit 7\r");

      const started: number = performance.now();
      const error: unknown = await fixture.waitForAsync(sessionId, () => false, "Nothing came.", SHELL_COLD_START_MS).then(() => null, (t: unknown) => t);
      const exitCode: string = process.platform === "win32" ? String.empty : " with exit code 7";

      assert.ok(error instanceof Error && error.message.startsWith(`Nothing came. The shell ended first, by Exit${exitCode}`), String(error));
      assert.ok(performance.now() - started < WAIT_MS, `The wait failed after ${String(performance.now() - started)} ms.`);
    });

  for (const shellId of posixShells)
    it(`[${shellId}] marks ${shellId}'s prompts and commands after the person's startup files`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const nonce: string = fixture.marks(sessionId)[0]?.nonce ?? String.empty;
      assert.deepEqual(await SuiteSteps.nonceFilesAsync(nonce), [], "The shell's nonce file stayed.");

      await fixture.typeAsync(sessionId, "echo \"[startup-$NOLDOVA_TEST_STARTUP] [nonce-$NOLDOVA_TERMINAL_NONCE_FILE]\"; (exit 3)\r");

      await fixture.waitForAsync(sessionId, () => /C.*D/u.test(fixture.kinds(sessionId)), "No command end mark arrived.", 2 * WAIT_MS);
      SuiteSteps.assertMarks(fixture.marks(sessionId), "3");
      await fixture.assertCwdAsync(sessionId);
      await fixture.waitForAsync(sessionId, t => t.includes("[startup-ran] [nonce-]"), "The startup files did not run or the nonce file's path stayed set.");
      await fixture.typeAsync(sessionId, `echo "[child-$(env | grep -c ${nonce})]"\r`);
      await fixture.waitForAsync(sessionId, t => t.includes("[child-0]"), "The shell's programs inherit its nonce.");
      const zsh: boolean = shellId === "zsh";
      await fixture.typeAsync(sessionId, zsh ? "export PS1\r" : `export PS1 PS0; echo "[line-$(env | grep -c ${nonce})]"\r`);
      if (!zsh)
        await fixture.waitForAsync(sessionId, t => t.includes("[line-0]"), "The line that exports bash's prompts hands its nonce on.");
      await fixture.typeAsync(sessionId, `echo "[exported-$(env | grep -c ${nonce})]"\r`);
      await fixture.waitForAsync(sessionId, t => t.includes("[exported-0]"), "An exported prompt hands the shell's nonce on.");
      if (process.platform === "linux") {
        await fixture.typeAsync(sessionId, `echo "[environ-$(tr '\\0' '\\n' < /proc/$$/environ | grep -c ${nonce})]"\r`);
        await fixture.waitForAsync(sessionId, t => t.includes("[environ-0]"), "The shell's starting environment holds its nonce.");
      }
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of posixShells.filter(t => t !== "zsh"))
    it(`[${shellId}] marks ${shellId}'s prompts with promptvars off, once after it turns on, and keeps an exported PS1 from programs`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      await writeFile(join(home, ".bashrc"), `shopt -u promptvars\n${BASH_STARTUP}`, "utf8");
      try {
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
        const nonce: string = fixture.marks(sessionId)[0]?.nonce ?? String.empty;

        await fixture.typeAsync(sessionId, "echo \"[promptvars-$(shopt -q promptvars && echo on || echo off)]\"; (exit 3)\r");

        await fixture.waitForAsync(sessionId, () => /C.*D/u.test(fixture.kinds(sessionId)), "No command end mark arrived.", 2 * WAIT_MS);
        SuiteSteps.assertMarks(fixture.marks(sessionId), "3");
        await fixture.waitForAsync(sessionId, t => t.includes("[promptvars-off]"), "promptvars stayed on.");
        await fixture.typeAsync(sessionId, "export PS1\r");
        await fixture.typeAsync(sessionId, `echo "[exported-$(env | grep -c ${nonce})]"\r`);
        await fixture.waitForAsync(sessionId, t => t.includes("[exported-0]"), "An exported prompt hands the shell's nonce on.");
        await fixture.typeAsync(sessionId, "shopt -s promptvars\r");
        await fixture.typeAsync(sessionId, "echo \"[promptvars-$(shopt -q promptvars && echo on || echo off)]\"\r");
        await fixture.waitForAsync(sessionId, t => t.includes("[promptvars-on]"), "promptvars stayed off.");
        await fixture.waitForQuietAsync(sessionId);
        assert.doesNotMatch(fixture.kinds(sessionId), /AA|BB/u, "Turning promptvars on added the prompt's marks twice.");
        await fixture.callAsync("terminal.close", { sessionId });
      }
      finally {
        await writeFile(join(home, ".bashrc"), BASH_STARTUP, "utf8");
      }
    });

  for (const shellId of posixShells)
    it(`[${shellId}] marks the end of a ${shellId} command line that starts with a subshell with its code, its start where the shell runs a hook for it, and no end for an empty line`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const hasStart: boolean = shellId === "zsh" || await hasPs0Async(join(home, "bash-version"));

      await fixture.typeAsync(sessionId, "(exit 4)\r");

      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("D"), "No command end mark arrived.", 2 * WAIT_MS);
      await fixture.waitForAsync(sessionId, () => /D.*B/u.test(fixture.kinds(sessionId)), "No prompt followed the command.", 2 * WAIT_MS);
      const marks: readonly ShellMarkView[] = fixture.marks(sessionId);
      const kinds: string = marks.map(t => t.kind).join(String.empty);
      if (hasStart)
        SuiteSteps.assertMarks(marks, "4");
      else
        assert.match(kinds, /^LP{0,6}AB[^C]*PDAB/u);
      assert.equal(marks.find(t => t.kind === "D")?.value, "4");
      const prompts: number = kinds.split("B").length;
      await fixture.typeAsync(sessionId, "\r");
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).split("B").length > prompts, "No prompt followed the empty line.", 2 * WAIT_MS);
      assert.equal(fixture.kinds(sessionId).split("D").length - 1, 1, `An empty line ended a command. Marks: ${fixture.kinds(sessionId)}.`);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of posixShells.filter(t => t !== "zsh"))
    it(`[${shellId}] sends no end mark again after a subshell's once the person's PROMPT_COMMAND replaces the integration's hooks`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const promptsAfter = (count: number): (() => boolean) => () => fixture.kinds(sessionId).split("B").length > count;

      await fixture.typeAsync(sessionId, "(exit 3)\r");
      await fixture.waitForAsync(sessionId, () => /D.*B/u.test(fixture.kinds(sessionId)), "No prompt followed the subshell's end.", 2 * WAIT_MS);
      const ended: string = fixture.kinds(sessionId);
      const prompts: number = ended.split("B").length;
      await fixture.typeAsync(sessionId, "unset PROMPT_COMMAND; PROMPT_COMMAND=:\r");
      await fixture.waitForAsync(sessionId, promptsAfter(prompts), "No prompt followed the line that replaces PROMPT_COMMAND.", 2 * WAIT_MS);
      await fixture.typeAsync(sessionId, "true\r");
      await fixture.waitForAsync(sessionId, promptsAfter(prompts + 1), "No prompt followed true.", 2 * WAIT_MS);
      await fixture.waitForQuietAsync(sessionId);

      const ends: readonly ShellMarkView[] = fixture.marks(sessionId).filter(t => t.kind === "D");
      assert.deepEqual(ends.map(t => t.value), ["3"], `A later prompt sent an end mark again. Marks: ${fixture.kinds(sessionId)}.`);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of posixShells)
    it(`[${shellId}] marks the end of ${shellId}'s continuation prompt, once for each line a command goes on to`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const marked: number = fixture.kinds(sessionId).length;

      await fixture.typeAsync(sessionId, "echo 'a\r");
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).slice(marked).endsWith("F"), "No continuation mark arrived.", 2 * WAIT_MS);
      await fixture.typeAsync(sessionId, "b\r");
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).slice(marked).endsWith("FF"), "No second continuation mark arrived.", 2 * WAIT_MS);
      await fixture.typeAsync(sessionId, "c'\r");

      await fixture.waitForAsync(sessionId, () => /FFC.*D/u.test(fixture.kinds(sessionId).slice(marked)), "No command end mark arrived.", 2 * WAIT_MS);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of powerShells)
    it(`[${shellId}] marks ${shellId}'s prompts and commands after the person's profiles`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      assert.deepEqual(await SuiteSteps.nonceFilesAsync(fixture.marks(sessionId)[0]?.nonce ?? String.empty), [], "The shell's nonce file stayed.");

      await fixture.typeAsync(sessionId, "\"[nonce-$env:NOLDOVA_TERMINAL_NONCE_FILE]\"; gi nx\r");

      await fixture.waitForAsync(sessionId, () => /C.*D/u.test(fixture.kinds(sessionId)), "No command end mark arrived.", 2 * WAIT_MS);
      SuiteSteps.assertMarks(fixture.marks(sessionId), "1");
      await fixture.assertCwdAsync(sessionId);
      await fixture.waitForAsync(sessionId, t => t.includes("[nonce-]"), "The nonce file's path stayed set.");
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of powerShells)
    it(`[${shellId}] runs ${shellId}'s profiles in order, at the global scope, after reading its nonce file`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      await SuiteSteps.withProfilesAsync(context, shellId, PROFILES, async () => {
        const sessionId: string = await openWithProfilesAsync(shellId);

        await fixture.typeAsync(sessionId, "\"[runs-$(Get-NoldovaProfileRuns)]\"; gi nx\r");

        await fixture.waitForAsync(sessionId, () => /C.*D/u.test(fixture.kinds(sessionId)), "No command end mark arrived.", 2 * WAIT_MS);
        SuiteSteps.assertMarks(fixture.marks(sessionId), "1");
        await fixture.waitForAsync(sessionId, t => t.includes("[runs-all,host]"), "The profiles did not both run at the global scope.");
        const text: string = fixture.text(sessionId);
        const folders: readonly string[] = await integrationFoldersAsync();
        assert.ok(folders.some(t => text.includes(`[searched-${t}]`)),
          `The first profile's program didn't search the integration folder, one of ${folders.join(", ")}.`);
        assert.ok(text.includes("The first profile failed."), "The first profile's error was not written.");
        assert.equal(text.includes(`[found-${fixture.marks(sessionId)[0]?.nonce ?? String.empty}]`), false, "A program a profile started read the nonce file.");
        await fixture.callAsync("terminal.close", { sessionId });
      });
    });

  for (const shellId of [...posixShells, ...powerShells])
    it(`[${shellId}] tells once when a ${shellId} command first prints, also after a delay, and nothing for a command that prints nothing`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const powerShell: boolean = POWERSHELL_IDS.includes(shellId);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const ended = (count: number): boolean => new RegExp(`(?:D[^D]*){${String(count)}}B$`, "u").test(fixture.kinds(sessionId));

      await fixture.typeAsync(sessionId, powerShell ? "$null = 1\r" : "true\r");
      await fixture.waitForAsync(sessionId, () => ended(1), "The silent command did not end.", 2 * WAIT_MS);
      assert.equal(fixture.printed(sessionId), 0, `A silent command printed. Output ends with: ${JSON.stringify(fixture.text(sessionId).slice(-OUTPUT_TAIL))}`);
      await fixture.typeAsync(sessionId, powerShell ? "Start-Sleep -Milliseconds 500; 'late'; 'later'\r" : "sleep 0.5; echo late; echo later\r");
      await fixture.waitForAsync(sessionId, () => ended(2), "The printing command did not end.", 2 * WAIT_MS);

      assert.equal(fixture.printed(sessionId), 1);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of [...posixShells, ...powerShells, ...fishShells])
    it(`[${shellId}] moves ${shellId} to a folder whose name holds spaces, quotes, other scripts and its own special characters, and answers with it`,
      async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        const name: string = powerShells.includes(shellId) ? POWERSHELL_MOVED_FOLDER : MOVED_FOLDER;
        await mkdir(join(workFolder, MOVED_FOLDER), { recursive: true });
        await mkdir(join(workFolder, name), { recursive: true });
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

        const changed: TerminalFolderChanged = TerminalFolderChanged.fromJson(await fixture.callAsync("terminal.changeFolder", { sessionId, folder: join(workFolder, name) }));

        assert.ok(changed.followsFolders && changed.cwd?.endsWith(name) === true, `The shell reported ${JSON.stringify(changed.toJson())}. Output ends with: ${JSON.stringify(fixture
          .text(sessionId)
          .slice(-OUTPUT_TAIL))}`);
        assert.equal(fixture.cwds(sessionId).at(-1), changed.cwd);
        if (shellId === "zsh" || powerShells.includes(shellId))
          assert.ok(!fixture.kinds(sessionId).includes("C"), `The move ran as a command. Output ends with: ${JSON.stringify(fixture
            .text(sessionId)
            .slice(-OUTPUT_TAIL))}`);
        if (name !== MOVED_FOLDER) {
          const refused: TerminalFolderChanged = TerminalFolderChanged.fromJson(await fixture.callAsync("terminal.changeFolder", { sessionId, folder: join(workFolder, MOVED_FOLDER) }));
          assert.deepEqual(refused.toJson(), { cwd: null, followsFolders: true, notTyped: null });
        }
        await fixture.callAsync("terminal.close", { sessionId });
      });

  for (const shellId of [...posixShells, ...powerShells, ...fishShells])
    it(`[${shellId}] reports ${shellId}'s working folder whole when its name holds U+009C`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      await mkdir(join(workFolder, C1_FOLDER), { recursive: true });
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

      await fixture.typeAsync(sessionId, POWERSHELL_IDS.includes(shellId) ? "cd \"c1-$([char] 0x9c)-folder\"\r" : fishShells.includes(shellId) ? "cd c1-\\u009c-folder\r" : "cd \"$(printf 'c1-\\302\\234-folder')\"\r");

      await fixture.waitForAsync(sessionId, () => fixture.cwds(sessionId).some(t => t.endsWith(C1_FOLDER)), "No working folder ended with the folder's whole name.", 2 * WAIT_MS);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of [...posixShells, ...fishShells])
    it(`[${shellId}] reports ${shellId}'s working folder whole when its name holds the mark's separator, and a backslash and a tab where the system allows them`,
      async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        await mkdir(join(workFolder, ESCAPED_FOLDER), { recursive: true });
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

        await fixture.typeAsync(sessionId, "cd escaped-*-folder\r");

        await fixture.waitForAsync(sessionId, () => fixture.cwds(sessionId).some(t => t.endsWith(ESCAPED_FOLDER)), "No working folder ended with the folder's whole name.",
          2 * WAIT_MS);
        await fixture.callAsync("terminal.close", { sessionId });
      });

  for (const shellId of [...posixShells, ...powerShells])
    it(`[${shellId}] shows a missing folder's note as written, dim and italic, on the rows above ${shellId}'s first prompt`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const missing: string = join(folder, SCRIPT_FOLDER);
      const sessionId: string = await fixture.openAsync(shellId, missing);
      const word: string = `after-note-${randomUUID().slice(0, 8)}`;

      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      await fixture.typeAsync(sessionId, `echo ${word.slice(0, -1)}'${word.slice(-1)}'\r`);
      await fixture.waitForAsync(sessionId, t => t.includes(word), "The shell did not echo.");
      const attachment: TerminalAttachment = TerminalAttachment.fromJson(await fixture.callAsync("terminal.attach", { sessionId, paneId: "p1" }));

      const note: string = `The folder ${missing.replaceAll("\u0007", "?")} does not exist, so this terminal opened in the home folder.`;
      const text: string = attachment.snapshot.replace(STYLES, String.empty);
      const noteStart: number = text.replaceAll("\r\n", String.empty).indexOf(note);
      assert.match(attachment.snapshot, NOTE_STYLE);
      assert.equal(noteStart, 0, `The note is not the terminal's first rows: ${JSON.stringify(text)}`);
      const rows: string[] = text.split("\r\n");
      const noteEnd: number = rows.findIndex((_, i) => rows.slice(0, i + 1).join(String.empty).length >= note.length);
      const typedRow: number = rows.findIndex(t => t.includes(`echo ${word.slice(0, -1)}`));
      assert.ok(noteEnd < typedRow && rows[noteEnd]?.endsWith("home folder.") === true, `The prompt is not below the note: ${JSON.stringify(text)}`);
      assert.doesNotMatch(text.replaceAll("\r\n", String.empty), /(?<!echo )ran-[abc]/u, "The folder's name ran as script.");
      const powerShell: boolean = POWERSHELL_IDS.includes(shellId);
      await fixture.typeAsync(sessionId, powerShell
        ? "\"[note-$env:NOLDOVA_TERMINAL_NOTE] [child-$(& (Get-Process -Id $PID).Path -NoProfile -Command '$env:NOLDOVA_TERMINAL_NOTE')]\"\r"
        : "echo \"[note-${NOLDOVA_TERMINAL_NOTE-}] [child-$(env | grep -c NOLDOVA_TERMINAL_NOTE)]\"\r");
      await fixture.waitForAsync(sessionId, t => t.includes(powerShell ? "[note-] [child-]" : "[note-] [child-0]"),
        "The shell or its programs hold the note's variable.");
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of powerShells)
    it(`[${shellId}] writes the note in ${shellId} under ConstrainedLanguage and removes its variable`, context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const script: string =
        `$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'\n${Resources.shellIntegrationPowerShellNote}\n"[gone-$env:NOLDOVA_TERMINAL_NOTE]"`;

      const result: SpawnSyncReturns<string> = spawnSync(executableOf(shellId), ["-NoProfile", "-NonInteractive", "-Command",
        script], { encoding: "utf8", timeout: WAIT_MS, windowsHide: true, env: { ...process.env, NOLDOVA_TERMINAL_NOTE: "a terminal's note" } });

      assert.equal(result.stderr, String.empty);
      assert.equal(result.stdout.trim(), "a terminal's note[gone-]");
    });

  if (covered.includes("cmd")) {
    it("[cmd] shows a missing folder's note as written, dim and italic, on the rows above Command Prompt's first prompt",
      async context => {
        context.skip(!shellIds.includes("cmd"), "cmd is not installed.");
        const missing: string = join(folder, CMD_FOLDER);
        const sessionId: string = await fixture.openAsync("cmd", missing);
        const word: string = `after-note-${randomUUID().slice(0, 8)}`;

        await fixture.typeAsync(sessionId, `echo ${word.slice(0, -1)}^${word.slice(-1)}\r`);
        await fixture.waitForAsync(sessionId, t => t.includes(word), "The shell did not echo.");
        const attachment: TerminalAttachment = TerminalAttachment.fromJson(await fixture.callAsync("terminal.attach", { sessionId, paneId: "p1" }));

        const note: string = `The folder ${missing} does not exist, so this terminal opened in the home folder.`;
        const text: string = attachment.snapshot.replace(STYLES, String.empty);
        assert.match(attachment.snapshot, NOTE_STYLE);
        assert.equal(text.replaceAll("\r\n", String.empty).indexOf(note), 0, `The note is not the terminal's first rows: ${JSON.stringify(text)}`);
        const rows: string[] = text.split("\r\n");
        const noteEnd: number = rows.findIndex((_, i) => rows.slice(0, i + 1).join(String.empty).length >= note.length);
        const typedRow: number = rows.findIndex(t => t.includes(`echo ${word.slice(0, -1)}`));
        assert.ok(noteEnd < typedRow && rows[noteEnd]?.endsWith("home folder.") === true, `The prompt is not below the note: ${JSON.stringify(text)}`);
        assert.doesNotMatch(text.replaceAll("\r\n", String.empty), /(?<!echo )ran-[def]/u, "The folder's name ran as commands.");
        const held: string = "[child-%NOLDOVA_TERMINAL_NOTE%]";
        await fixture.typeAsync(sessionId, `cmd /d /c echo ${held}\r`);
        await fixture.waitForAsync(sessionId, t => t.split(held).length > 2, "The shell or its programs hold the note's variable.");
        await fixture.callAsync("terminal.close", { sessionId });
      });

    for (const expansion of ["/v:off", "/v:on"])
      it(`has Command Prompt write a note as it is, and clear its variable, with delayed expansion ${expansion.slice(3)}`, context => {
        context.skip(process.platform !== "win32", "Command Prompt runs on Windows only.");
        const commandPrompt: string = join(process.env["SystemRoot"] ?? String.empty, "System32", "cmd.exe");
        const note: string = "\u001b[2;3mThe folder C:\\a & echo ran-x | %PATH% !PATH! ^& (y) <z> \"q\" does not exist.\u001b[0m";
        const line: string = Resources.formatCmdNoteLine(commandPrompt, "NOLDOVA_TERMINAL_NOTE",
          `"${commandPrompt}" /d /c echo [gone-%NOLDOVA_TERMINAL_NOTE^%]`)
          .replace("/s /k", "/s /c");

        const result: SpawnSyncReturns<string> = spawnSync(commandPrompt, [`/d ${expansion} ${line}`],
          { encoding: "utf8", timeout: WAIT_MS, windowsVerbatimArguments: true, env: { ...process.env, NOLDOVA_TERMINAL_NOTE: note } });

        assert.equal(result.stderr, String.empty);
        assert.equal(result.stdout, `${note}\r\n[gone-%NOLDOVA_TERMINAL_NOTE%]\r\n`);
      });
  }

  for (const shellId of [...posixShells, ...powerShells])
    it(`[${shellId}] keeps each ${shellId} command a person starts for every terminal of that shell, and tells where the line starts at its prompt`,
      async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        const other: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

        await fixture.typeAsync(sessionId, "echo noldova-317\r");
        await vi.waitFor(() => assert.deepEqual([fixture.commandsAdded(sessionId), fixture.commandsAdded(other)],
          [["echo noldova-317"], ["echo noldova-317"]]), { timeout: WAIT_MS, interval: TEXT_POLL_MS });
        await fixture.waitForAsync(sessionId, () => /C[^B]*B[^C]*$/u.test(fixture.kinds(sessionId)), "No prompt after the command.");
        await fixture.typeAsync(sessionId, "echo nol");
        await fixture.waitForAsync(sessionId, t => t.slice(t.lastIndexOf("\u0007")).replace(STYLES, String.empty).includes("echo nol"), "The typed text was not echoed.");
        await fixture.waitForQuietAsync(sessionId);
        const typing: TerminalAttachment = TerminalAttachment.fromJson(await fixture.callAsync("terminal.attach", { sessionId, paneId: "p1" }));

        assert.equal(typing.input?.rowsAbove, 0);
        assert.ok((typing.input?.column ?? 0) > 0, `The line starts at ${JSON.stringify(typing.input?.toJson() ?? null)}.`);
        assert.equal(typing.commands[0], "echo noldova-317");
        await fixture.typeAsync(sessionId, "\u0003");
        if (shellId === "pwsh") {
          await fixture.waitForQuietAsync(sessionId);
          await fixture.typeAsync(sessionId, "\"[prediction-$((Get-PSReadLineOption).PredictionSource)]\"\r");
          await fixture.waitForAsync(sessionId, t => /\[prediction-(?!None\])\w+\]/u.test(t), "PSReadLine's own predictions were turned off.");
        }
        await fixture.callAsync("terminal.close", { sessionId });
        await fixture.callAsync("terminal.close", { sessionId: other });
      });

  for (const shellId of [...posixShells, ...powerShells])
    it(`[${shellId}] reads a ${shellId} command over several lines by its first line, and the line again from where a prompt redrawn in place starts it`,
      async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        const continuation: string = POWERSHELL_IDS.includes(shellId) ? "`" : "\\";
        const prompted: () => boolean = () => /C[^B]*B[^C]*$/u.test(fixture.kinds(sessionId));
        const waitForCommandAsync: (command: string) => Promise<void> = command => vi.waitFor(() => assert.ok(fixture.commandsAdded(sessionId).includes(command),
          `The commands kept were ${JSON.stringify(fixture.commandsAdded(sessionId))}.`), { timeout: WAIT_MS, interval: TEXT_POLL_MS });
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
        await fixture.typeAsync(sessionId, `${REDRAW_BINDINGS.get(shellId) ?? String.empty}\r`);
        await fixture.waitForAsync(sessionId, prompted, "No prompt after the key binding.");

        await fixture.typeAsync(sessionId, `echo noldova-one ${continuation}\r`);
        await fixture.waitForQuietAsync(sessionId);
        await fixture.typeAsync(sessionId, "noldova-two\r");
        await waitForCommandAsync(`echo noldova-one ${continuation}`);
        await fixture.waitForAsync(sessionId, prompted, "No prompt after the command over several lines.");
        await fixture.typeAsync(sessionId, "echo nol");
        await fixture.waitForAsync(sessionId, t => t.slice(t.lastIndexOf("\u0007")).replace(STYLES, String.empty).includes("echo nol"), "The typed text was not echoed.");
        await fixture.waitForQuietAsync(sessionId);
        const marked: number = fixture.kinds(sessionId).length;
        await fixture.typeAsync(sessionId, "\u0007");
        await fixture.waitForAsync(sessionId, t => fixture.kinds(sessionId).length > marked &&
          fixture.kinds(sessionId).endsWith("B") &&
          t.slice(t.lastIndexOf("\u0007")).replace(STYLES, String.empty).includes("echo nol"), "The prompt was not redrawn with the typed text.");
        await fixture.typeAsync(sessionId, "dova-redrawn\r");

        await waitForCommandAsync("echo noldova-redrawn");
        await fixture.callAsync("terminal.close", { sessionId });
      });

  for (const shellId of [...posixShells, ...powerShells])
    it(`[${shellId}] completes each name so ${shellId} reads it as itself, from a print command or PowerShell's -Path`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const names: string = join(folder, `names-${shellId}`);
      await mkdir(names);
      for (const name of COMPLETED_NAMES)
        await writeFile(join(names, name), String.empty, "utf8");
      const isPowerShell: boolean = POWERSHELL_IDS.includes(shellId);
      const sessionId: string = await fixture.openAsync(shellId, names);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

      for (const name of COMPLETED_NAMES) {
        const line: string = `${isPowerShell ? "Get-Item -Path " : "printf '[%s]\\n' "}${name.startsWith("~") ? "~r" : name.charAt(0)}`;
        const completion: TerminalCompletion = await fixture.completeAsync(sessionId, line);
        assert.deepEqual(completion.items.map(t => t.label), [name]);
        const text: string = `${line.slice(0, completion.replaceFrom)}${completion.items[0]?.text ?? String.empty}`;
        const typed: number = fixture.kinds(sessionId).length;
        await fixture.typeAsync(sessionId, `${text}${isPowerShell ? " | ForEach-Object { \"[$($_.Name)]\" }" : String.empty}\r`);
        await fixture.waitForAsync(sessionId, t => t.includes(`[${name}]`), `${shellId} did not read ${JSON.stringify(text)} as ${JSON.stringify(name)}.`);
        await fixture.waitForPromptAsync(sessionId, typed, `${shellId} did not prompt again after ${JSON.stringify(text)}.`);
      }

      await mkdir(join(names, "g[1]"));
      await writeFile(join(names, "g[1]", "in.txt"), String.empty, "utf8");
      const folderLine: string = isPowerShell ? "Get-Item -Path g" : "printf '[%s]\\n' g";
      const folderCompletion: TerminalCompletion = await fixture.completeAsync(sessionId, folderLine);
      assert.equal(folderCompletion.items.length, 1);
      const fileLine: string = `${folderLine.slice(0, folderCompletion.replaceFrom)}${folderCompletion.items[0]?.text ?? String.empty}i`;
      const fileCompletion: TerminalCompletion = await fixture.completeAsync(sessionId, fileLine);
      assert.deepEqual(fileCompletion.items.map(t => t.label), ["in.txt"]);
      const fileText: string = `${fileLine.slice(0, fileCompletion.replaceFrom)}${fileCompletion.items[0]?.text ?? String.empty}`;
      const fileTyped: number = fixture.kinds(sessionId).length;
      await fixture.typeAsync(sessionId, `${fileText}${isPowerShell ? " | ForEach-Object { \"[$($_.Name)]\" }" : String.empty}\r`);
      await fixture.waitForAsync(sessionId, t => t.includes("in.txt]"), `${shellId} did not read ${JSON.stringify(fileText)} as g[1]/in.txt.`);
      await fixture.waitForPromptAsync(sessionId, fileTyped, `${shellId} did not prompt again after ${JSON.stringify(fileText)}.`);

      if (isPowerShell) {
        const nativeLine: string = `& '${process.execPath.replaceAll("'", "''")}' -e "console.log('<'+process.argv[1]+'>')" e`;
        const nativeCompletion: TerminalCompletion = await fixture.completeAsync(sessionId, nativeLine);
        assert.deepEqual(nativeCompletion.items.map(t => t.label), ["e[1]"]);
        const nativeText: string = `${nativeLine.slice(0, nativeCompletion.replaceFrom)}${nativeCompletion.items[0]?.text ?? String.empty}`;
        const nativeTyped: number = fixture.kinds(sessionId).length;
        await fixture.typeAsync(sessionId, `${nativeText}\r`);
        await fixture.waitForAsync(sessionId, t => t.includes("<e[1]>"), `${shellId} did not pass ${JSON.stringify(nativeText)} to a native program as e[1].`);
        await fixture.waitForPromptAsync(sessionId, nativeTyped, `${shellId} did not prompt again after ${JSON.stringify(nativeText)}.`);
      }
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of [...posixShells, ...powerShells])
    it(`[${shellId}] completes ${shellId}'s commands from its PATH at the prompt, once a command changes it`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const bin: string = join(folder, `bin-${shellId}`);
      await mkdir(bin);
      await writeFile(join(bin, process.platform === "win32" ? "noldovaprobe.cmd" : "noldovaprobe"), process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n",
        { encoding: "utf8", mode: 0o755 });
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const completeAsync = async (): Promise<readonly string[]> => {
        await fixture.waitForCompletionsAsync(sessionId, POWERSHELL_IDS.includes(shellId));
        return (await fixture.completeWholeAsync(sessionId, "noldovapro")).items.map(t => t.label);
      };
      assert.deepEqual(await completeAsync(), []);

      const changePathAsync = async (line: string): Promise<readonly string[]> => {
        const marked: number = fixture.kinds(sessionId).length;
        await fixture.typeAsync(sessionId, line);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > marked && fixture.kinds(sessionId).endsWith("B"),
          `${shellId} did not prompt again after PATH changed.`);
        return completeAsync();
      };
      const added: readonly string[] = await changePathAsync(POWERSHELL_IDS.includes(shellId)
        ? `$env:PATH = '${bin}' + [IO.Path]::PathSeparator + $env:PATH\r`
        : `export PATH="${shellId === "git-bash" ? "$(cygpath -u '" + bin + "')" : bin}:$PATH"\r`);
      const grown: readonly string[] = await changePathAsync(POWERSHELL_IDS.includes(shellId)
        ? "$env:PATH = $env:PATH + [IO.Path]::PathSeparator + ('x' * 20000)\r"
        : "export PATH=\"$PATH:/$(printf '%020000d' 0)\"\r");

      assert.deepEqual([added, grown], [["noldovaprobe"], []]);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of [...posixShells.filter(t => t === "zsh"), ...powerShells])
    it(`[${shellId}] asks ${shellId}'s own completion for a command's options through its hidden binding, which changes neither the screen nor the history`,
      async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        const isPowerShell: boolean = POWERSHELL_IDS.includes(shellId);
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
        const promptAsync = async (line: string): Promise<void> => {
          const marked: number = fixture.kinds(sessionId).length;
          await fixture.typeAsync(sessionId, line);
          await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > marked && fixture.kinds(sessionId).endsWith("B"),
            `${shellId} did not prompt again.`);
        };
        const readCounts = (): readonly number[] => [...fixture.text(sessionId).matchAll(/\[history-(\d+)\]/gu)].map(t => Number(t[1]));
        const historyLine: string = isPowerShell ? "echo \"[history-$(@(Get-History).Count)]\"\r" : "echo \"[history-$(fc -l 1 | wc -l | tr -d ' ')]\"\r";
        const countHistoryAsync = async (): Promise<number> => {
          const known: number = readCounts().length;
          await fixture.typeAsync(sessionId, historyLine);
          await fixture.waitForAsync(sessionId, () => readCounts().length > known && fixture.kinds(sessionId).endsWith("B"),
            `${shellId} did not count its history and prompt again.`);
          const count: number | undefined = readCounts().at(-1);
          assert.ok(!Object.isUndefined(count), `${shellId} printed no history count.`);
          return count;
        };
        await promptAsync(isPowerShell
          ? "function noldovaprobe { param([switch] $Alpha, [string] $Beta) }\r"
          : "autoload -Uz compinit && compinit -u -D && _noldova_probe() { compadd -- --alpha --beta gamma } && compdef _noldova_probe noldovaprobe\r");
        if (isPowerShell)
          await promptAsync("$null = TabExpansion2 -inputScript 'noldovaprobe -' -cursorColumn 14\r");
        const counted: number = await countHistoryAsync();
        assert.equal(fixture.marks(sessionId).findLast(t => t.value?.startsWith("Options=") === true)?.value, "Options=1");
        await fixture.typeAsync(sessionId, "noldovaprobe -");
        await fixture.waitForQuietAsync(sessionId);
        const screen = async (paneId: string): Promise<string> =>
          TerminalAttachment.fromJson(await fixture.callAsync("terminal.attach", { sessionId, paneId })).snapshot;
        const before: string = await screen("p1");
        if (!isPowerShell) {
          const attached: number = fixture.kinds(sessionId).length;
          await fixture.callAsync("terminal.complete", { sessionId, line: "noldovaprobe -", cursor: 14, asksShell: true });
          await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).slice(attached).includes("O"),
            `${shellId} did not answer the ask after the attach.`, OPTIONS_WAIT_MS);
        }
        await fixture.waitForQuietAsync(sessionId);
        const marked: string = fixture.kinds(sessionId);

        const askedAt: number = performance.now();
        const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete",
          { sessionId, line: "noldovaprobe -", cursor: 14, asksShell: true }));
        const returnedIn: number = Math.round(performance.now() - askedAt);
        const optionsIn: number | null = await vi.waitFor(() => {
          assert.ok(fixture.kinds(sessionId).slice(marked.length).includes("O"));
          return Math.round(performance.now() - askedAt);
        }, { timeout: OPTIONS_WAIT_MS, interval: OPTIONS_POLL_MS })
          .catch(() => null);
        await fixture.waitForQuietAsync(sessionId);
        const after: string = await screen("p2");
        const answeredMarks: string = fixture.kinds(sessionId).slice(marked.length);
        const answer: string = `The completion answered in ${returnedIn} ms, and the options mark ` +
          `${Object.isNull(optionsIn) ? `didn't come within ${OPTIONS_WAIT_MS} ms of the ask` : `came ${optionsIn} ms after the ask`}. It answered ${JSON.stringify(completion.toJson())}, with marks ${answeredMarks === String.empty ? "none" : answeredMarks} after ` +
          `it asked and the last options mark ${JSON.stringify(fixture.marks(sessionId).findLast(t => t.kind === "O")?.value ?? null)}. ` +
          `Marks: ${fixture.kinds(sessionId)}. Output ends with: ${JSON.stringify(fixture.text(sessionId).slice(-OUTPUT_TAIL))}`;
        await fixture.typeAsync(sessionId, "\u007f".repeat(14));
        const recounted: number = await countHistoryAsync();

        assert.deepEqual([completion.isShellTab, completion.items.map(t => [t.label, t.kind])],
          [false, isPowerShell ? [["-Alpha", "Option"], ["-Beta", "Option"]] : [["--alpha", "Option"], ["--beta", "Option"]]], answer);
        assert.equal(after, before, "The binding changed the screen.");
        assert.equal(answeredMarks, "O", "The binding sent marks other than its answer, such as a prompt or a command's.");
        assert.equal(recounted - counted, 1, `The history grew by more than the line that counts it: from ${counted} to ${recounted}.`);
        await fixture.callAsync("terminal.close", { sessionId });
      });

  for (const shellId of powerShells)
    it(`[${shellId}] answers a fresh ${shellId}'s first ask for options with its options and the screen unchanged, or with the shell's own Tab`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const marked: number = fixture.kinds(sessionId).length;
      await fixture.typeAsync(sessionId, "function noldovaprobe { param([switch] $Alpha, [string] $Beta) }\r");
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > marked && fixture.kinds(sessionId).endsWith("B"), `${shellId} did not prompt again.`);
      assert.equal(fixture.marks(sessionId).findLast(t => t.value?.startsWith("Options=") === true)?.value, "Options=1");
      await fixture.typeAsync(sessionId, "noldovaprobe -");
      await fixture.waitForQuietAsync(sessionId);
      const screen = async (paneId: string): Promise<string> =>
        TerminalAttachment.fromJson(await fixture.callAsync("terminal.attach", { sessionId, paneId })).snapshot;
      const before: string = await screen("p1");

      const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete",
        { sessionId, line: "noldovaprobe -", cursor: 14, asksShell: true }));
      await fixture.waitForQuietAsync(sessionId);
      const after: string = await screen("p2");

      const answer: string = `It answered ${JSON.stringify(completion.toJson())}. Output ends with: ${JSON.stringify(fixture.text(sessionId).slice(-OUTPUT_TAIL))}`;
      if (completion.isShellTab)
        assert.deepEqual(completion.items, [], answer);
      else {
        assert.deepEqual(completion.items.map(t => [t.label, t.kind]), [["-Alpha", "Option"], ["-Beta", "Option"]], answer);
        assert.equal(after, before, "The binding changed the screen.");
      }
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of posixShells.filter(t => t !== "zsh"))
    it(`[${shellId}] registers no completion binding in ${shellId}, whose request for options sends it nothing`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const boundTyped: number = fixture.kinds(sessionId).length;
      await fixture.typeAsync(sessionId, "echo \"[bound-$(bind -X | grep -c noldova)]\"\r");
      await fixture.waitForAsync(sessionId, t => t.includes("[bound-0]"), `${shellId} has a binding of the module's.`);
      await fixture.waitForPromptAsync(sessionId, boundTyped, `${shellId} did not prompt again after listing its bindings.`);
      await fixture.typeAsync(sessionId, "ls -");
      await fixture.waitForQuietAsync(sessionId);
      const marked: string = fixture.kinds(sessionId);

      const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete",
        { sessionId, line: "ls -", cursor: 4, asksShell: true }));
      await fixture.waitForQuietAsync(sessionId);

      assert.deepEqual([completion.isShellTab, completion.items.filter(t => t.kind === "Option")], [false, []]);
      assert.equal(fixture.kinds(sessionId), marked, "The request reached the shell.");
      assert.ok(!fixture.marks(sessionId).some(t => t.value === "Options=1"), "A prompt said a binding is in place.");
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of [...posixShells.filter(t => t === "zsh"), ...powerShells])
    it(`[${shellId}] keeps ${shellId}'s own binding of the completion binding's key and registers none`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const isPowerShell: boolean = POWERSHELL_IDS.includes(shellId);
      const checkAsync = async (): Promise<void> => {
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
        const boundTyped: number = fixture.kinds(sessionId).length;
        await fixture.typeAsync(sessionId, isPowerShell
          ? "\"[bound-$((Get-PSReadLineKeyHandler -Bound | Where-Object Key -like 'F12*').Key -join ',')]\"\r"
          : "echo \"[bound-$(bindkey '^[[24;7~' | cut -d' ' -f2)]\"\r");
        await fixture.waitForAsync(sessionId, t => t.includes(isPowerShell ? "[bound-F12]" : "[bound-beep]"), `${shellId} lost the person's binding.`);
        await fixture.waitForPromptAsync(sessionId, boundTyped, `${shellId} did not prompt again after listing its bindings.`);
        const marked: string = fixture.kinds(sessionId);

        const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete",
          { sessionId, line: "ls -", cursor: 4, asksShell: true }));
        await fixture.waitForQuietAsync(sessionId);

        assert.deepEqual([completion.isShellTab, completion.items.filter(t => t.kind === "Option")], [false, []]);
        assert.equal(fixture.kinds(sessionId), marked, "The request reached the shell.");
        assert.ok(!fixture.marks(sessionId).some(t => t.value === "Options=1"), "A prompt said a binding is in place.");
        await fixture.callAsync("terminal.close", { sessionId });
      };
      if (isPowerShell) {
        await SuiteSteps.withProfilesAsync(context, shellId, [BOUND_PROFILE], checkAsync);
        return;
      }
      await writeFile(join(home, ".zshrc"), `${ZSH_STARTUP}bindkey '^[[24;7~' beep\n`, "utf8");
      try {
        await checkAsync();
      }
      finally {
        await writeFile(join(home, ".zshrc"), ZSH_STARTUP, "utf8");
      }
    });

  for (const shellId of posixShells)
    it(`[${shellId}] finds the names ${shellId} would run, its keywords, aliases and functions too, once a prompt reports them`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const findAsync = async (): Promise<readonly string[]> => {
        await fixture.waitForCompletionsAsync(sessionId, false);
        return TerminalMissingCommands.fromJson(await fixture.callAsync("terminal.findCommands",
          { sessionId, names: ["if", "cd", "ls", "noldovaalias", "noldovafunction", "noldovanone"] })).names;
      };
      const findsAsync = (missing: readonly string[]): Promise<void> => vi.waitFor(async () => assert.deepEqual(await findAsync(), missing),
        { timeout: WAIT_MS, interval: TEXT_POLL_MS });
      if (shellId === "git-bash" && !fixture.marks(sessionId).some(t => t.value?.startsWith("Names=") === true)) {
        assert.deepEqual(await findAsync(), []);
        await fixture.waitForCompletionsAsync(sessionId, false);
        const builtins: readonly string[] = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete", { sessionId, line: "expor", cursor: 5 }))
          .items.map(t => t.label);
        assert.deepEqual(builtins, ["export"]);
        await fixture.callAsync("terminal.close", { sessionId });
        context.skip("Git Bash before bash 5.3 sends no names, since its subshell at each prompt would be slow.");
      }
      await findsAsync(["noldovaalias", "noldovafunction", "noldovanone"]);

      const marked: number = fixture.kinds(sessionId).length;
      await fixture.typeAsync(sessionId, "alias noldovaalias=ls; noldovafunction() { :; }; _noldovahelper() { :; }\r");
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > marked && fixture.kinds(sessionId).endsWith("B"),
        `${shellId} did not prompt again after the names changed.`);

      const names: readonly string[] = (fixture.marks(sessionId).findLast(t => t.value?.startsWith("Names=") === true)?.value ?? String.empty).split(" ");
      await findsAsync(["noldovanone"]);
      assert.deepEqual([names.includes("noldovafunction"), names.includes("_noldovahelper")], [true, false]);
      await fixture.waitForCompletionsAsync(sessionId, false);
      const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete", { sessionId, line: "noldovaf", cursor: 8 }));
      assert.deepEqual(completion.items.map(t => t.label), ["noldovafunction"]);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of powerShells)
    it(`[${shellId}] finds the names ${shellId} would run: a profile's function, modules' commands it never imports, a program and a name it runs with Get-`,
      async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        const logged: number = fixture.context.log.callsOf("write").length;
        const modules: string = join(dirname(workFolder), `modules-${shellId}`);
        const imported: string = join(dirname(workFolder), `imported-${shellId}`);
        const marking: string = `Set-Content -LiteralPath '${imported.replaceAll("'", "''")}' -Value 'imported'\n`;
        await mkdir(join(modules, "NoldovaProbe"), { recursive: true });
        await mkdir(join(modules, "NoldovaBare"), { recursive: true });
        await writeFile(join(modules, "NoldovaProbe", "NoldovaProbe.psm1"), `${marking}function Get-NoldovaProbe { }\nfunction Invoke-NoldovaProbe { }\n`, "utf8");
        await writeFile(join(modules, "NoldovaProbe", "NoldovaProbe.psd1"),
          "@{ ModuleVersion = '1.0'; RootModule = 'NoldovaProbe.psm1'; FunctionsToExport = @('Get-NoldovaProbe', 'Invoke-NoldovaProbe') }\n", "utf8");
        await writeFile(join(modules, "NoldovaBare", "NoldovaBare.psm1"), `${marking}function Invoke-NoldovaBare { }\n`, "utf8");
        // A runner's first scan of its many modules can pass the lookup's 10 seconds, and PowerShell keeps a scan in its module analysis cache only by running on
        // about 10 seconds after it, so the cache is warmed first: this test checks which names a lookup finds, and the lookup's own late scan has its own test.
        // The warming starts in the setup, so the tests before this one run while it does.
        await warmings.get(shellId);
        await SuiteSteps.withProfilesAsync(context, shellId, PROFILES, async () => {
          const sessionId: string = await openWithProfilesAsync(shellId);
          const marked: number = fixture.kinds(sessionId).length;

          await fixture.typeAsync(sessionId, `$env:PSModulePath = '${modules.replaceAll("'", "''")}' + [IO.Path]::PathSeparator + $env:PSModulePath\r`);
          await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > marked && fixture.kinds(sessionId).endsWith("B"),
            `${shellId} did not prompt again after its PSModulePath changed.`);

          const requested: number = fixture.context.requests.length;
          const missing: readonly string[] = TerminalMissingCommands.fromJson(await fixture.callAsync("terminal.findCommands", { sessionId,
            names: ["Get-NoldovaProfileRuns", "NoldovaProfileRuns", "Invoke-NoldovaProbe", "NoldovaProbe", "Invoke-NoldovaBare", "whoami", "noldovanone",
              "nöldovanone"] })).names;
          const names: readonly string[] = (fixture.marks(sessionId).findLast(t => t.value?.startsWith("Names=") === true)?.value ?? String.empty).split(" ");
          const isImported: boolean = await stat(imported).then(() => true, () => false);
          const lookups: readonly ProcessRequest[] = fixture.context.requests.slice(requested).filter(t => t.arguments.includes("-EncodedCommand"));
          const found: readonly unknown[] = [missing, names.includes("Get-NoldovaProfileRuns"), names.includes("Invoke-NoldovaProbe"), isImported];
          const written: readonly unknown[] = fixture.context.log.callsOf("write").slice(logged).map(t => t[0]);
          const notes: readonly string[] = [...missing.includes("whoami") ? [SuiteSteps.describeProgramLookups(lookups)] : [],
            ...written.length > 0 ? [`During this test the runtime logged ${JSON.stringify(written)}.`] : []];
          const expected: readonly unknown[] = [["noldovanone", "nöldovanone"], true, false, false];
          if (notes.length === 0)
            assert.deepEqual(found, expected);
          else
            assert.deepEqual(found, expected, `Got ${JSON.stringify(found)}. ${notes.join(" ")}`);
          await fixture.callAsync("terminal.close", { sessionId });
        });
      });

  for (const shellId of posixShells)
    it(`[${shellId}] never finds a folder missing under ${shellId}'s autocd, nor a file a zsh suffix alias runs`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const folder: string = join(dirname(workFolder), `autocd-${shellId}`);
      await mkdir(join(folder, "noldovafolder"), { recursive: true });
      await writeFile(join(folder, READY_FILE), String.empty, "utf8");
      const sessionId: string = await fixture.openAsync(shellId, folder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      if (shellId === "git-bash" && !fixture.marks(sessionId).some(t => t.value?.startsWith("Names=") === true)) {
        await fixture.callAsync("terminal.close", { sessionId });
        context.skip("Git Bash before bash 5.3 sends no names, since its subshell at each prompt would be slow.");
      }
      const findAsync = async (): Promise<readonly string[]> => {
        await fixture.waitForCompletionsAsync(sessionId, false);
        return TerminalMissingCommands.fromJson(await fixture.callAsync("terminal.findCommands",
          { sessionId, names: ["noldovafolder", "notes.noldovasuffix", "noldovanone"] })).names;
      };
      const findsAsync = (missing: readonly string[]): Promise<void> => vi.waitFor(async () => assert.deepEqual(await findAsync(), missing),
        { timeout: WAIT_MS, interval: TEXT_POLL_MS });
      await findsAsync(["noldovafolder", "notes.noldovasuffix", "noldovanone"]);

      const marked: number = fixture.kinds(sessionId).length;
      const start: number = fixture.text(sessionId).length;
      await fixture.typeAsync(sessionId, shellId === "zsh"
        ? "setopt autocd; alias -s noldovasuffix=cat\r"
        : "shopt -s autocd 2>/dev/null || echo noldova$((6 * 7))noautocd\r");
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > marked && fixture.kinds(sessionId).endsWith("B"),
        `${shellId} did not prompt again after autocd turned on.`);
      const hasAutocd: boolean = !fixture.text(sessionId).slice(start).includes("noldova42noautocd");

      await findsAsync(shellId === "zsh" ? ["noldovanone"] : [...hasAutocd ? [] : ["noldovafolder"], "notes.noldovasuffix", "noldovanone"]);
      assert.equal(fixture.text(sessionId).includes("invalid shell option"), false, `${shellId}'s prompt hook printed shopt's error.`);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of posixShells)
    it(`[${shellId}] keeps ${shellId}'s names list out of set -x's trace and of the environment, and leaves xtrace on for the person's commands`,
      async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
        const marked: number = fixture.kinds(sessionId).length;
        const start: number = fixture.text(sessionId).length;

        await fixture.typeAsync(sessionId, "env | grep -c -E '^__noldova_(names|path)='; set -x; noldovatraced() { :; }\r");
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > marked && fixture.kinds(sessionId).endsWith("B"),
          `${shellId} did not prompt again after set -x.`);
        await fixture.typeAsync(sessionId, "echo noldova$((6 * 7))\r");
        await fixture.waitForAsync(sessionId, t => t.slice(start).split("noldova42").length > 2, `${shellId} traced no command after set -x.`);

        const text: string = fixture.text(sessionId).slice(start);
        assert.match(text, /[\n\u0007]0\r?\n/u);
        assert.deepEqual(text.split("\n").filter(t => t.startsWith("+") && (t.includes("__noldova_names") || t.includes("compgen"))), []);
        await fixture.callAsync("terminal.close", { sessionId });
      });

  if (covered.includes("git-bash")) {
    it("[git-bash] completes Git Bash's commands from its start PATH again once cygpath can't convert its PATH", async context => {
      context.skip(!shellIds.includes("git-bash"), "Git Bash is not installed.");
      const bin: string = join(folder, "bin-probe");
      const failing: string = join(folder, "bin-failing-cygpath");
      await mkdir(bin);
      await mkdir(failing);
      await writeFile(join(bin, "noldovaprobe.cmd"), "@echo off\r\n", "utf8");
      await writeFile(join(failing, "cygpath"), "#!/bin/sh\nexit 1\n", { encoding: "utf8", mode: 0o755 });
      const sessionId: string = await fixture.openAsync("git-bash", workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const changePathAsync = async (added: string): Promise<readonly string[]> => {
        const marked: number = fixture.kinds(sessionId).length;
        await fixture.typeAsync(sessionId, `export PATH="$(cygpath -u '${added}'):$PATH"\r`);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > marked && fixture.kinds(sessionId).endsWith("B"),
          "Git Bash did not prompt again after PATH changed.");
        await fixture.waitForCompletionsAsync(sessionId, false);
        return (await fixture.completeWholeAsync(sessionId, "noldovapro")).items.map(t => t.label);
      };

      assert.deepEqual([await changePathAsync(bin), await changePathAsync(failing)], [["noldovaprobe"], []]);
      await fixture.callAsync("terminal.close", { sessionId });
    });

    it("sends no /tmp of Git Bash's own when cygpath fails at its first prompt, and completes /tmp/ in the TEMP it started with",
      async context => {
        context.skip(!shellIds.includes("git-bash") || !shellIds.includes("cmd"), "Git Bash or Command Prompt is not installed.");
        const logged: number = fixture.context.log.callsOf("write").length;
        const cmdId: string = await fixture.openAsync("cmd", workFolder);
        await fixture.typeAsync(cmdId, "echo [%TEMP%]\r");
        await fixture.waitForAsync(cmdId, t => START_TEMP.test(t), "Command Prompt did not print the TEMP a shell starts with.");
        const startTemp: string = START_TEMP.exec(fixture.text(cmdId))?.[1] ?? String.empty;
        await fixture.callAsync("terminal.close", { sessionId: cmdId });
        const failing: string = join(folder, "bin-failing-cygpath-at-start");
        const probe: string = `noldova-temp-${randomUUID().slice(0, 8)}`;
        await mkdir(failing);
        await writeFile(join(failing, "cygpath"), "#!/bin/sh\nexit 1\n", { encoding: "utf8", mode: 0o755 });
        await writeFile(join(startTemp, probe), String.empty, "utf8");
        await writeFile(join(home, ".bashrc"), `${BASH_STARTUP}export PATH="$(cygpath -u '${failing}'):$PATH"\n`, "utf8");
        try {
          const sessionId: string = await fixture.openAsync("git-bash", workFolder);
          await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

          const line: string = `printf '[%s]\\n' /tmp/${probe.slice(0, -2)}`;
          const askedAt: number = Date.now();
          const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete", { sessionId, line, cursor: line.length }));
          const answeredIn: number = Date.now() - askedAt;
          const listedAt: number = Date.now();
          const entries: readonly string[] = await readdir(startTemp);
          const listedIn: number = Date.now() - listedAt;

          assert.deepEqual(fixture.marks(sessionId).filter(t => t.value?.startsWith(Resources.temporaryFolderProperty) === true), []);
          assert.deepEqual(completion.items.map(t => t.label), [probe], `The completion answered in ${answeredIn} ms with ${JSON.stringify(completion.toJson())}. ` +
            `Listing ${startTemp} after it took ${listedIn} ms and found ${entries.length} entries, the probe ${entries.includes(probe) ? "among them" : "not among them"}. ` +
            `During this test the runtime logged ${JSON.stringify(fixture.context.log.callsOf("write").slice(logged))}.`);
          await fixture.callAsync("terminal.close", { sessionId });
        }
        finally {
          await writeFile(join(home, ".bashrc"), BASH_STARTUP, "utf8");
          await rm(join(startTemp, probe), { force: true });
        }
      });

    it("[git-bash] completes Git Bash's own paths with the files it shows there", async context => {
      context.skip(!shellIds.includes("git-bash"), "Git Bash is not installed.");
      const sessionId: string = await fixture.openAsync("git-bash", workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const completed: (readonly string[])[] = [];
      for (const path of ["/etc/bash.bashr", "/usr/bin/cygpat", "/bin/cygpat"]) {
        const line: string = `ls ${path}`;
        const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete", { sessionId, line, cursor: line.length }));
        completed.push(completion.items.map(t => t.label));
      }

      assert.deepEqual(completed, [["bash.bashrc"], ["cygpath.exe"], ["cygpath.exe"]]);
      await fixture.callAsync("terminal.close", { sessionId });
    });

    it("[git-bash] sends Git Bash's /tmp as cygpath -w /tmp prints it, and completes /tmp/ in that folder", async context => {
      context.skip(!shellIds.includes("git-bash"), "Git Bash is not installed.");
      const sessionId: string = await fixture.openAsync("git-bash", workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const sent: readonly string[] = fixture
        .marks(sessionId)
        .map(t => t.value ?? String.empty)
        .filter(t => t.startsWith(Resources.temporaryFolderProperty))
        .map(t => t.slice(Resources.temporaryFolderProperty.length).replace(Resources.markScannerEscapedCharacter,
          (_, code: string) => String.fromCharCode(Number.parseInt(code, Resources.hexadecimalRadix))));
      await fixture.typeAsync(sessionId, "printf '<tmp=%s>\\n' \"$(cygpath -w /tmp)\"\r");
      await fixture.waitForAsync(sessionId, t => PRINTED_TEMP.test(t), "Git Bash did not print cygpath -w /tmp.");
      const printed: string = PRINTED_TEMP.exec(fixture.text(sessionId))?.[1] ?? String.empty;
      const probe: string = `noldova-temp-${randomUUID().slice(0, 8)}`;
      await writeFile(join(printed, probe), String.empty, "utf8");
      try {
        const line: string = `printf '[%s]\\n' /tmp/${probe.slice(0, -2)}`;
        const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete", { sessionId, line, cursor: line.length }));

        assert.deepEqual(sent, [printed]);
        assert.deepEqual(completion.items.map(t => t.label), [probe]);
        await fixture.callAsync("terminal.close", { sessionId });
      }
      finally {
        await rm(join(printed, probe), { force: true });
      }
    });
  }

  if (covered.includes("zsh")) {
    it("[zsh] keeps a zsh command without its right prompt, and tells where the right prompt starts after the prompt redraws in place",
      async context => {
        context.skip(!shellIds.includes("zsh"), "zsh is not installed.");
        const sessionId: string = await fixture.openAsync("zsh", workFolder);
        const prompted: () => boolean = () => /C[^B]*B[^C]*$/u.test(fixture.kinds(sessionId));
        const right: string = "[right-317]";
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
        await fixture.typeAsync(sessionId, "RPROMPT=\"[right-$((300 + 17))]\"; bindkey '^G' reset-prompt\r");
        await fixture.waitForAsync(sessionId, t => prompted() && fixture.kinds(sessionId).endsWith("BRE") && t.slice(t.lastIndexOf("6973;B;")).includes(right),
          "No prompt with the right prompt after setting it.");

        await fixture.typeAsync(sessionId, "echo nol");
        await fixture.waitForAsync(sessionId, t => t.slice(t.lastIndexOf("\u0007")).replace(STYLES, String.empty).includes("echo nol"), "The typed text was not echoed.");
        await fixture.waitForQuietAsync(sessionId);
        const marked: number = fixture.kinds(sessionId).length;
        await fixture.typeAsync(sessionId, "\u0007");
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).slice(marked).includes("R"), "The prompt was not redrawn with its right prompt.");
        await fixture.waitForQuietAsync(sessionId);
        const typing: TerminalAttachment = TerminalAttachment.fromJson(await fixture.callAsync("terminal.attach", { sessionId, paneId: "p1" }));
        await fixture.typeAsync(sessionId, "dova-right\r");

        const column: number = typing.input?.column ?? 0;
        assert.ok((typing.input?.rightPrompt ?? 0) > column + "echo nol".length, `The line starts at ${JSON.stringify(typing.input?.toJson() ?? null)}.`);
        await vi.waitFor(() => assert.ok(fixture.commandsAdded(sessionId).includes("echo noldova-right"),
          `The commands kept were ${JSON.stringify(fixture.commandsAdded(sessionId))}.`), { timeout: WAIT_MS, interval: TEXT_POLL_MS });
        assert.deepEqual(fixture.commandsAdded(sessionId).filter(t => t.includes(right)), []);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).endsWith("BRE"), "No prompt with the right prompt after the command.");
        const changed: TerminalFolderChanged = TerminalFolderChanged.fromJson(await fixture.callAsync("terminal.changeFolder", { sessionId, folder: workFolder }));
        assert.ok(changed.followsFolders && !Object.isNull(changed.cwd), `The shell reported ${JSON.stringify(changed.toJson())} at a prompt with a right prompt.`);
        await fixture.callAsync("terminal.close", { sessionId });
      });
  }

  for (const shellId of fishShells)
    it(`[${shellId}] marks ${shellId}'s prompts and commands after config.fish, keeps the person's prompts' status, and hands no nonce or folder on`,
      async context => {
        context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
        const sessionId: string = await fixture.openAsync(shellId, workFolder);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
        const nonce: string = fixture.marks(sessionId)[0]?.nonce ?? String.empty;
        assert.deepEqual(await SuiteSteps.nonceFilesAsync(nonce), [], "The shell's nonce file stayed.");

        await fixture.typeAsync(sessionId, "echo \"[startup-$NOLDOVA_TEST_STARTUP] [nonce-$NOLDOVA_TERMINAL_NONCE_FILE] [data-$XDG_DATA_DIRS]\"; false\r");

        await fixture.waitForAsync(sessionId, () => /C.*D/u.test(fixture.kinds(sessionId)), "No command end mark arrived.", 2 * WAIT_MS);
        SuiteSteps.assertMarks(fixture.marks(sessionId), "1");
        await fixture.assertCwdAsync(sessionId);
        const shown: string = `[startup-ran] [nonce-] [data-${DATA_FOLDERS}`;
        await fixture.waitForAsync(sessionId, t => t.includes(shown) &&
          !t
            .slice(t.indexOf(shown), t.indexOf("]", t.indexOf(shown) + shown.length))
            .includes(Resources.integrationFolderPrefix), "config.fish did not run, or the nonce file's path or the integration's data folder stayed set.");
        await fixture.waitForAsync(sessionId, t => t.includes("[st-1]> ") && t.includes("[rt-1]"), "The person's prompts lost the command's status.");
        assert.ok(fixture.kinds(sessionId).includes("R"), `No right prompt mark arrived. Marks: ${fixture.kinds(sessionId)}.`);
        await fixture.typeAsync(sessionId, `echo "[child-"(env | grep -c ${nonce})"]"\r`);
        await fixture.waitForAsync(sessionId, t => t.includes("[child-0]"), "The shell's programs inherit its nonce.");
        await fixture.callAsync("terminal.close", { sessionId });
      });

  for (const shellId of fishShells)
    it(`[${shellId}] answers an ask for options with ${shellId}'s own completions that start with -, the screen unchanged and no other mark sent`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      const prompted: number = fixture.kinds(sessionId).length;
      await fixture.typeAsync(sessionId, "complete -c noldovaprobe -l alpha; complete -c noldovaprobe -l beta; complete -c noldovaprobe -a gamma\r");
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).length > prompted && /B(?:RE)*$/u.test(fixture.kinds(sessionId)),
        `${shellId} did not prompt again.`);
      assert.equal(fixture.marks(sessionId).findLast(t => t.value?.startsWith("Options=") === true)?.value, "Options=1");
      await fixture.typeAsync(sessionId, "noldovaprobe -");
      await fixture.waitForQuietAsync(sessionId);
      const screen = async (paneId: string): Promise<string> =>
        TerminalAttachment.fromJson(await fixture.callAsync("terminal.attach", { sessionId, paneId })).snapshot;
      const attached: number = fixture.kinds(sessionId).length;
      const before: string = await screen("p1");
      await fixture.callAsync("terminal.complete", { sessionId, line: "noldovaprobe -", cursor: 14, asksShell: true });
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).slice(attached).includes("O"), "fish did not answer the first ask.");
      const marked: string = fixture.kinds(sessionId);

      const completion: TerminalCompletion = TerminalCompletion.fromJson(await fixture.callAsync("terminal.complete",
        { sessionId, line: "noldovaprobe -", cursor: 14, asksShell: true }));
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).slice(marked.length).includes("O"), "fish did not answer the second ask.");
      const answered: string = fixture.kinds(sessionId).slice(marked.length);

      const answer: string = `It answered ${JSON.stringify(completion.toJson())}. Output ends with: ${JSON.stringify(fixture.text(sessionId).slice(-OUTPUT_TAIL))}`;
      assert.deepEqual([completion.isShellTab, completion.items.map(t => [t.label, t.kind])], [false, [["--alpha", "Option"], ["--beta", "Option"]]], answer);
      assert.equal(await screen("p2"), before, "The binding changed the screen.");
      assert.equal(answered, "O", "The binding sent marks other than its answer.");
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of UNOFFERED_SHELL_IDS.filter(t => covered.includes(t)))
    it(`[${shellId}] leaves ${shellId} out of the shells it offers, though the shells file lists it, since it can't integrate it`, async context => {
      const listed: readonly string[] = (await readFile("/etc/shells", "utf8").catch(() => String.empty)).split("\n").map(t => t.trim());
      context.skip(!listed.some(t => t.endsWith(`/${shellId}`)), `The shells file doesn't list ${shellId}.`);

      assert.deepEqual([shellIds.includes(shellId), shellIds.length > 0], [false, true]);
    });

  for (const shellId of plainShells)
    it(`[${shellId}] starts ${shellId} without integration, and reports the folder it started in`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);

      await fixture.typeAsync(sessionId, "echo plain-shell\r");

      await fixture.waitForAsync(sessionId, t => t.split("plain-shell").length > 2, "The shell did not echo.");
      assert.equal(fixture.text(sessionId).includes("\u001b]6973;"), false);
      await fixture.waitForAsync(sessionId, () => fixture.cwds(sessionId).length > 0, "No working folder was reported.");
      await fixture.assertCwdAsync(sessionId);
      await fixture.callAsync("terminal.close", { sessionId });
    });

  for (const shellId of PASTE_SHELL_IDS.filter(t => covered.includes(t)))
    it(`[${shellId}] runs one line and two lines pasted as the pane pastes them, bracketed when ${shellId} asks for it`, async context => {
      context.skip(!shellIds.includes(shellId), `${shellId} is not installed.`);
      const sessionId: string = await fixture.openAsync(shellId, workFolder);
      const word: string = `pasted-${randomUUID().slice(0, 8)}`;
      const isMarked: boolean = shellId !== "cmd";
      const split: string = isMarked ? "\"\"" : "^";
      if (isMarked)
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
      else
        await fixture.waitForAsync(sessionId, t => t.includes(">"), "No prompt arrived.", SHELL_COLD_START_MS);
      await fixture.waitForQuietAsync(sessionId);

      const first: boolean = await fixture.pasteAsync(sessionId, `echo ${word}-o${split}ne`);
      const marked: number = isMarked ? fixture.kinds(sessionId).length : -1;
      await fixture.typeAsync(sessionId, "\r");
      await fixture.waitForAsync(sessionId, t => t.includes(`${word}-one`), "The pasted line did not run.");
      await fixture.waitForPasteReadyAsync(sessionId, marked);
      const second: boolean = await fixture.pasteAsync(sessionId, `echo ${word}-tw${split}o\necho ${word}-thre${split}e`);
      await fixture.typeAsync(sessionId, "\r");

      await fixture.waitForAsync(sessionId, t => t.includes(`${word}-two`) && t.includes(`${word}-three`), "The two pasted lines did not both run.");
      assert.deepEqual([first, second], [isMarked, isMarked], "Git Bash's pastes went unbracketed, or Command Prompt's bracketed.");
      await fixture.callAsync("terminal.close", { sessionId });
    });
}

function defineZshHistoryTests(): void {
  const zsh: string = process.platform === "win32" ? String.empty : spawnSync("/bin/sh", ["-c", "command -v zsh"], { encoding: "utf8" }).stdout.trim();
  let folder: string = String.empty;
  let home: string = String.empty;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "noldova-terminal-history-"));
    home = join(folder, "home");
    await mkdir(join(home, "own"), { recursive: true });
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(folder, { force: true, recursive: true });
  });

  function print(args: readonly string[], environment: Readonly<Record<string, string>>, text: string): string {
    const result: SpawnSyncReturns<string> = spawnSync(zsh, [...args, "-i", "-c", `print -r -- "[shown-${text}]"`], {
      encoding: "utf8",
      input: String.empty,
      timeout: WAIT_MS,
      env: { PATH: process.env["PATH"] ?? String.empty, HOME: home, TERM: "xterm-256color", skip_global_compinit: "1", ...environment }
    });
    return /\[shown-([^\]]*)\]/u.exec(result.stdout)?.[1] ?? assert.fail(`zsh printed no text: ${JSON.stringify([result.stdout, result.stderr])}`);
  }

  async function printIntegratedAsync(args: readonly string[], environment: Readonly<Record<string, string>>, systemZshrc: string, text: string): Promise<string> {
    const integration: ShellIntegration = new ShellIntegration(new FileSystemWriter(), folder, new FakeModuleLog(), null, new FakeModuleSettings(), process.platform);
    try {
      const launch: ShellLaunch = await integration.prepareAsync(new Shell("zsh", "zsh", TerminalShellKind.Zsh, zsh, args, false), TEST_NONCE, environment);
      const scripts: string = launch.environment["ZDOTDIR"] ?? String.empty;
      assert.equal(dirname(scripts), folder, "The integration wrote no scripts in the test's folder.");
      await writeFile(join(scripts, ".zshrc"), systemZshrc + Resources.shellIntegrationZshInteractive, "utf8");
      return print([...launch.args], { ...environment, ...launch.environment }, text);
    }
    finally {
      await integration.disposeAsync();
    }
  }

  const cases: readonly ZshHistoryCase[] = [
    new ZshHistoryCase("the home folder without a ZDOTDIR", ".zsh_history"),
    new ZshHistoryCase("the ZDOTDIR the shell starts with", "own/.zsh_history", [], "own"),
    new ZshHistoryCase("the ZDOTDIR the person's .zshenv sets", "own/.zsh_history", [[".zshenv", "ZDOTDIR=$HOME/own\n"]]),
    new ZshHistoryCase("the home folder when the person's .zshenv unsets ZDOTDIR", ".zsh_history", [["own/.zshenv", "unset ZDOTDIR\n"]], "own"),
    new ZshHistoryCase("the file the person's .zshrc sets", "own/history", [[".zshrc", "HISTFILE=$HOME/own/history\n"]]),
    new ZshHistoryCase("the file the person's .zshrc makes from the system's", ".zsh_history.own", [[".zshrc", "HISTFILE=$HISTFILE.own\n"]])
  ];
  for (const { description, expected, files, folder: zdotdir } of cases)
    for (const args of [["-l"], []])
      it(`[zsh] is in ${description}, in a ${args.length > 0 ? "login" : "non-login"} shell`, async context => {
        context.skip(zsh === String.empty, "zsh is not installed.");
        for (const [name, content] of files)
          await writeFile(join(home, name), content, "utf8");

        const file: string = await printIntegratedAsync(args, Object.isNull(zdotdir) ? {} : { ZDOTDIR: join(home, zdotdir) },
          process.platform === "darwin" ? String.empty : SYSTEM_ZSHRC, HISTORY_FILE);

        assert.equal(file, join(home, expected));
      });

  for (const { description, zdotdir, file, line } of [
    { description: "no ZDOTDIR", zdotdir: null, file: ".zshenv", line: String.empty },
    { description: "one from the environment", zdotdir: "own", file: ".zshenv", line: String.empty },
    { description: "one .zshenv sets", zdotdir: null, file: ".zshenv", line: "ZDOTDIR=$HOME/own\n" },
    { description: "one .zshenv exports", zdotdir: null, file: ".zshenv", line: "export ZDOTDIR=$HOME/own\n" },
    { description: "one .zshenv unsets", zdotdir: "own", file: "own/.zshenv", line: "unset ZDOTDIR\n" },
    { description: "one .zprofile unsets", zdotdir: "own", file: "own/.zprofile", line: "unset ZDOTDIR\n" },
    { description: "one .zshrc unsets", zdotdir: "own", file: "own/.zshrc", line: "unset ZDOTDIR\n" }
  ])
    for (const args of [["-l"], []])
      it(`[zsh] is the one zsh uses without the integration, whose startup files see the same ZDOTDIR, with ${description}, in a ${args.length > 0 ? "login" : "non-login"} shell`,
        async context => {
          context.skip(zsh === String.empty, "zsh is not installed.");
          for (const place of [String.empty, "own/"])
            for (const name of [".zshenv", ".zprofile", ".zshrc", ".zlogin"])
              await writeFile(join(home, place, name), `SEEN+=" ${place}${name}=\${ZDOTDIR-unset}"\n` +
                (name === ".zshrc" ? "HISTFILE=${ZDOTDIR:-$HOME/chosen}/history\n" : String.empty) + (`${place}${name}` === file ? line : String.empty), "utf8");
          const environment: Readonly<Record<string, string>> = Object.isNull(zdotdir) ? {} : { ZDOTDIR: join(home, zdotdir) };
          const text: string = `$SEEN end=\${ZDOTDIR-unset} exported=$(printenv ZDOTDIR) history=${HISTORY_FILE}`;

          const integrated: string = await printIntegratedAsync(args, environment, String.empty, text);

          assert.equal(integrated, print(args, environment, text));
        });

  it("stays unset, or as the environment sets it, where no system-wide zshrc names one", async context => {
    context.skip(zsh === String.empty || process.platform === "darwin", "macOS's own zshrc always names a history file.");
    const own: string = join(home, "own", "history");

    const files: readonly string[] = [await printIntegratedAsync(["-l"], {}, String.empty, HISTORY_FILE),
      await printIntegratedAsync(["-l"], { HISTFILE: own }, String.empty, HISTORY_FILE)];

    assert.deepEqual(files, ["unset", own]);
  });

  for (const { shown, zshrc, file } of [
    { shown: "macOS's own history file", zshrc: String.empty, file: ".zsh_history" },
    { shown: "[zsh] a history file of the person's own", zshrc: "HISTFILE=$HOME/own/history\nHISTSIZE=100\nSAVEHIST=100\n", file: "own/history" }
  ])
    it(`${shown} gives the arrow key the commands of two terminals open at once, after one exits and the app closes the other and opens again`, async context => {
      context.skip(zsh === String.empty, "zsh is not installed.");
      context.skip(zshrc === String.empty && process.platform !== "darwin", "Only macOS's own zshrc names a history file.");
      await writeFile(join(home, ".zshrc"), zshrc, "utf8");
      vi.stubEnv("HOME", home);
      vi.stubEnv("ZDOTDIR", undefined);
      vi.stubEnv("HISTFILE", undefined);
      vi.stubEnv("skip_global_compinit", "1");
      const toCommand = (name: string): string => `echo noldova-${name}; echo "[folder-$__noldova_zdotdir]"`;
      const openAsync = async (fixture: RuntimeFixture): Promise<string> => {
        const sessionId: string = await fixture.openAsync("zsh", home);
        await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);
        return sessionId;
      };
      const first: RuntimeFixture = new RuntimeFixture();
      try {
        await first.part.activateAsync(first.context);
        const [exited, closed]: readonly [string, string] = [await openAsync(first), await openAsync(first)];
        for (const [sessionId, name] of [[exited, "exited"], [closed, "closed"]] as const) {
          await first.typeAsync(sessionId, `${toCommand(name)}\r`);
          await first.waitForAsync(sessionId, () => /C.*D.*B$/u.test(first.kinds(sessionId)), "No prompt followed the command.");
        }
        const integrationFolder: string = /\[folder-(\/[^\]]+)\]/u.exec(first.text(exited))?.[1] ?? assert.fail("The shell named no integration folder.");

        await first.typeAsync(exited, END_OF_INPUT);
        await vi.waitFor(() => assert.ok(!Object.isNull(first.exitOf(exited)), "The shell did not exit."), { timeout: WAIT_MS, interval: TEXT_POLL_MS });
        const left: readonly string[] = await readdir(integrationFolder);

        assert.ok(left.includes(".zshrc") && !left.some(t => t.includes("history")), `The integration's folder holds ${left.join(", ")}.`);
      }
      finally {
        await first.part.deactivateAsync();
        await first.context.endAsync();
      }
      const history: string = await readFile(join(home, file), "utf8");
      assert.deepEqual([toCommand("exited"), toCommand("closed")].filter(t => !history.includes(t)), [], `The history file holds ${JSON.stringify(history)}.`);

      const second: RuntimeFixture = new RuntimeFixture();
      try {
        await second.part.activateAsync(second.context);
        const recalled: string[] = [];
        for (const presses of [1, 2]) {
          const sessionId: string = await openAsync(second);
          await second.typeAsync(sessionId, `${ARROW_UP.repeat(presses)}\r`);
          await second.waitForAsync(sessionId, () => second.commandsAdded(sessionId).length > 0, "The arrow key brought back no command.");
          recalled.push(...second.commandsAdded(sessionId));
        }

        assert.deepEqual(recalled, [toCommand("closed"), toCommand("exited")]);
      }
      finally {
        await second.part.deactivateAsync();
        await second.context.endAsync();
      }
    });
}

function defineNonceFileTests(): void {
  it("is readable by the person's account alone, in a folder only it reads, whatever its parent passes on", async () => {
    const parent: string = await mkdtemp(join(tmpdir(), "noldova-terminal-parent-"));
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    const integration: ShellIntegration = new ShellIntegration(new FileSystemWriter(), parent, new FakeModuleLog(),
      FolderAccess.create(process.platform, new CommandRunner(context), process.env), new FakeModuleSettings(), process.platform);
    try {
      PrivateFolder.passOnRead(parent);
      const launch: ShellLaunch = await integration.prepareAsync(new Shell("bash", "Bash", TerminalShellKind.Bash, "/bin/bash", [], false), TEST_NONCE, {});
      const nonceFile: string = launch.nonceFile ?? String.empty;

      assert.equal(await readFile(nonceFile, "utf8"), `${TEST_NONCE}\n`);
      for (const path of [dirname(nonceFile), nonceFile])
        PrivateFolder.assertPrivate(path);
    }
    finally {
      await integration.disposeAsync();
      await context.endProgramsAsync();
      await rm(parent, { recursive: true, force: true });
    }
  });
}

function defineStoreInstallTests(): void {
  const storePowerShell: string = join(process.env["LOCALAPPDATA"] ?? String.empty, "Microsoft", "WindowsApps", "pwsh.exe");

  it("is the default shell when no other PowerShell 7 is installed, and starts as PowerShell 7 with its integration", async context => {
    context.skip(process.platform !== "win32", "The Microsoft Store and its app execution aliases exist only on Windows.");
    context.skip(!await new FileSystemReader().isProgramAsync(storePowerShell), "This Windows has no Store install of PowerShell 7.");
    const fixture: RuntimeFixture = new RuntimeFixture();
    await OwnFolder.useAsync("noldova-terminal-store-", async folder => {
      const workFolder: string = join(folder, WORK_FOLDER);
      await mkdir(workFolder);
      vi.stubEnv("ProgramFiles", folder);
      vi.stubEnv("PATH", join(process.env["SystemRoot"] ?? String.empty, "System32"));
      await fixture.part.activateAsync(fixture.context);
      const shells: TerminalShells = TerminalShells.fromJson(await fixture.callAsync("terminal.shells", null));
      assert.equal(shells.shells.find(t => t.isDefault)?.id, "pwsh");
      const sessionId: string = await fixture.openAsync("pwsh", workFolder);
      await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

      await fixture.typeAsync(sessionId, "\"[version-$($PSVersionTable.PSVersion.Major)] [home-$PSHOME]\"; gi nx\r");

      await fixture.waitForAsync(sessionId, () => /C.*D/u.test(fixture.kinds(sessionId)), "No command end mark arrived.", 2 * WAIT_MS);
      SuiteSteps.assertMarks(fixture.marks(sessionId), "1");
      await fixture.waitForAsync(sessionId, t => /\[version-7\] \[home-[^\]]*WindowsApps/u.test(t), "PowerShell 7 from the Store did not answer.");
      await fixture.callAsync("terminal.close", { sessionId });
    }, () => fixture.endAsync());
  });
}

function defineRestrictedPolicyTests(shellIds: readonly string[]): void {
  for (const shellId of shellIds)
    it(`refuses ${shellId}'s profile and still marks its prompts`, async context => {
      context.skip(process.platform !== "win32", "Execution policies apply only to PowerShell on Windows.");
      const fixture: RuntimeFixture = new RuntimeFixture();
      await OwnFolder.useAsync("noldova-terminal-policy-", async folder => {
        const workFolder: string = join(folder, WORK_FOLDER);
        await mkdir(workFolder);
        vi.stubEnv("PSExecutionPolicyPreference", "Restricted");
        vi.stubEnv(PROFILE_RUN_VARIABLE, PROFILE_RUN);
        await fixture.part.activateAsync(fixture.context);
        context.skip(!(await fixture.shellIdsAsync()).includes(shellId), `${shellId} is not installed.`);
        await SuiteSteps.withProfilesAsync(context, shellId, [POLICY_PROFILE], async () => {
          const sessionId: string = await fixture.openAsync(shellId, workFolder);
          await fixture.waitForAsync(sessionId, () => fixture.kinds(sessionId).includes("B"), "No prompt mark arrived.", SHELL_COLD_START_MS);

          await fixture.typeAsync(sessionId, "\"[runs-$($NoldovaProfileRuns -join ',')]\"; gi nx\r");

          await fixture.waitForAsync(sessionId, () => /^LP{0,6}AB.*PD/u.test(fixture.kinds(sessionId)), "No command end mark arrived.", 2 * WAIT_MS);
          assert.equal(fixture.marks(sessionId).find(t => t.kind === "D")?.value, "1");
          await fixture.waitForAsync(sessionId, t => t.includes("[runs-]"), "The profile ran under the Restricted policy.");
          await fixture.callAsync("terminal.close", { sessionId });
        });
      }, () => fixture.endAsync());
    });
}

function defineReadProfileTests(): void {
  it("is removed once the other PowerShell lets it go", async context => {
    context.skip(process.platform !== "win32", "Only Windows keeps a file that another program has open from being removed or written.");
    const held: string[] = [];
    await SuiteSteps.withProfilesAsync(context, "powershell", [POLICY_PROFILE], async profiles => {
      held.push(...profiles);
      await SuiteSteps.holdAsync(profiles[0] ?? String.empty);
    });

    assert.equal(held.length, 1);
    assert.equal(await stat(held[0] ?? String.empty).then(() => true, () => false), false);
  });

  it("replaces an ended run's profile once the other PowerShell lets it go", async context => {
    context.skip(process.platform !== "win32", "Only Windows keeps a file that another program has open from being removed or written.");
    const profile: string = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$PROFILE.CurrentUserAllHosts"],
      { encoding: "utf8", timeout: WAIT_MS, windowsHide: true })
      .stdout.trim();
    const ended: SpawnSyncReturns<string> = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "exit"], { encoding: "utf8", timeout: WAIT_MS, windowsHide: true });
    await mkdir(dirname(profile), { recursive: true });
    const isNew: boolean = await writeFile(profile, `if ($env:${PROFILE_RUN_VARIABLE} -ne '${ended.pid}-${randomUUID()}') { return }\n${POLICY_PROFILE}`,
      { encoding: "utf8", flag: "wx" })
      .then(() => true, () => false);
    assert.ok(isNew || Object.isUndefined(process.env["CI"]), `powershell already has ${profile}; move it aside.`);
    context.skip(!isNew, `powershell already has ${profile}.`);
    await SuiteSteps.holdAsync(profile);
    let replaced: string = String.empty;

    await SuiteSteps.withProfilesAsync(context, "powershell", [POLICY_PROFILE], async profiles => {
      replaced = await readFile(profiles[0] ?? String.empty, "utf8");
    });

    assert.equal(PROFILE_GUARD.exec(replaced)?.[1], String(process.pid));
  });
}

function profileTime(step: string): string {
  return `if ($env:${PROFILE_TIMES_VARIABLE}) { Add-Content -LiteralPath $env:${PROFILE_TIMES_VARIABLE} -Value "${step} $([DateTime]::UtcNow.ToString('o'))" -ErrorAction SilentlyContinue }\n`;
}

function executableOf(shellId: string): string {
  return SHELL_FILES.get(shellId) ?? shellId;
}

async function warmModuleCacheAsync(shellId: string): Promise<void> {
  const warming: ChildProcess = spawn(executableOf(shellId), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
    `Get-Command -Name '[n]oldovawarm' -ErrorAction SilentlyContinue | Out-Null; Start-Sleep -Milliseconds ${Resources.powerShellLookupCacheMilliseconds}`],
  { stdio: "ignore", windowsHide: true });
  const [code]: unknown[] = await once(warming, "exit");
  assert.equal(code, 0, `Warming ${shellId}'s module analysis cache failed.`);
}

function isEndedRunProfile(content: string): boolean {
  const guard: RegExpExecArray | null = PROFILE_GUARD.exec(content);
  if (Object.isNull(guard) || !WRITTEN_PROFILES.includes(content.slice(guard[0].length)))
    return false;
  try {
    process.kill(Number(guard[1]), 0);
    return false;
  }
  catch (error) {
    return error instanceof Error && "code" in error && error.code === "ESRCH";
  }
}

async function integrationFoldersAsync(): Promise<readonly string[]> {
  const names: string[] = [];
  for (const folder of (await readdir(tmpdir(), { withFileTypes: true })).filter(t => t.isDirectory() && t.name.startsWith("noldova-terminal-")))
    if (await stat(join(tmpdir(), folder.name, "noldova.bash")).then(() => true, () => false))
      names.push(folder.name);
  return names;
}

async function hasPs0Async(file: string): Promise<boolean> {
  const [major = 0, minor = 0]: number[] = (await readFile(file, "utf8")).split(".").map(Number);
  return major > 4 || (major === 4 && minor >= 4);
}
