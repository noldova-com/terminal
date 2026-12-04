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
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type PseudoTerminal, PseudoTerminalRequest, type Registration } from "@noldova/desktop.runtime";
import { FakeModuleLog, FakeModuleSettings } from "@noldova/desktop.runtime/testing";
import { TerminalShellKind } from "@noldova/terminal.protocol";
import * as nodePty from "node-pty";
import { afterAll, afterEach, beforeAll, beforeEach, describe, it } from "vitest";

import { Shell } from "../../src/models/shell.ts";
import type { ShellLaunch } from "../../src/models/shell-launch.ts";
import { Resources } from "../../src/resources.ts";
import { FileSystemWriter } from "../../src/services/file-system-writer.ts";
import { ShellIntegration } from "../../src/services/shell-integration.ts";
import { SupervisedTerminals } from "../fixtures/supervised-terminals.fixture.ts";

class WslStartFixture {
  public static readonly nonce: string = "0123456789abcdef0123456789abcdef";
  public readonly home: string;
  private readonly folder: string;
  private readonly bin: string;

  public constructor(folder: string) {
    this.folder = folder;
    this.home = join(folder, "home");
    this.bin = join(folder, "bin");
  }

  public findShell(name: string): string {
    return spawnSync("/bin/sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim();
  }

  public async runAsync(terminals: SupervisedTerminals, shellFile: string, expected: readonly string[]): Promise<string> {
    await mkdir(this.home, { recursive: true });
    await mkdir(this.bin, { recursive: true });
    const getent: string = join(this.bin, "getent");
    await writeFile(getent, `#!/bin/sh\nprintf '%s\\n' 'monalisa:x:1000:1000::${this.home}:${shellFile}'\n`);
    await chmod(getent, 0o755);
    const script: string = join(this.folder, "start.sh");
    await writeFile(script, Resources.shellIntegrationWslStart);
    const integration: ShellIntegration = new ShellIntegration(new FileSystemWriter(), this.folder, new FakeModuleLog(), null, new FakeModuleSettings(), process.platform);
    try {
      const launch: ShellLaunch = await integration.prepareAsync(
        new Shell("wsl-Ubuntu", "Ubuntu", TerminalShellKind.Wsl, "/usr/bin/wsl.exe", ["-d", "Ubuntu"], false), WslStartFixture.nonce, {});
      const terminal: PseudoTerminal = await terminals.startAsync(new PseudoTerminalRequest(nodePty, "/bin/sh", [script], this.home, 80, 24,
        { ...launch.environment, PATH: `${this.bin}:${process.env["PATH"] ?? String.empty}`, HOME: this.home, TERM: "xterm-256color", WSL_DISTRO_NAME: "Ubuntu" }));
      let output: string = String.empty;
      await new Promise<void>(resolve => {
        const data: Registration = terminal.onOutput(t => {
          output += t;
          if (expected.every(e => output.includes(e))) {
            data[Symbol.dispose]();
            resolve();
          }
        });
        void terminal.exited.then(() => resolve());
      });
      return output;
    }
    finally {
      await integration.disposeAsync();
    }
  }

  public mark(kind: string, value: string | null = null): string {
    return `\u001b]6973;${kind};${WslStartFixture.nonce}${Object.isNull(value) ? String.empty : `;${value}`}\u0007`;
  }
}

describe.skipIf(process.platform === "win32")("WSL start script", () => {
  let folder: string = String.empty;
  let terminals: SupervisedTerminals;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "noldova-wsl-start-"));
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  beforeEach(async () => {
    terminals = await SupervisedTerminals.createAsync();
  });

  afterEach(async () => {
    await terminals.endAsync();
  });

  it("prints the note itself before a login shell without the bash or zsh scripts starts", () => {
    const result: SpawnSyncReturns<string> = spawnSync("/bin/sh", ["-c", Resources.shellIntegrationWslStart], {
      encoding: "utf8",
      input: String.empty,
      timeout: 20_000,
      env: { PATH: process.env["PATH"] ?? String.empty, HOME: folder, SHELL: "/bin/sh", NOLDOVA_TERMINAL_FOLDER: folder, NOLDOVA_TERMINAL_NOTE: "Run login." }
    });

    assert.deepEqual([result.error, result.stdout.startsWith("Run login.")], [undefined, true]);
  });

  it("starts the login shell getent names, bash, with the integration, which reports the distribution's home at its first prompt", async () => {
    const fixture: WslStartFixture = new WslStartFixture(await mkdtemp(join(folder, "bash-")));

    const expected: readonly string[] = [fixture.mark("A"), fixture.mark("P", `Home=${fixture.home}`)];

    const output: string = await fixture.runAsync(terminals, fixture.findShell("bash"), expected);

    assert.deepEqual(expected.map(t => output.includes(t)), [true, true], output.slice(-1_500));
  }, 20_000);

  it("starts the login shell getent names, zsh, with the integration, which reports the distribution's home at its first prompt", async context => {
    const fixture: WslStartFixture = new WslStartFixture(await mkdtemp(join(folder, "zsh-")));
    const zsh: string = fixture.findShell("zsh");
    context.skip(zsh === String.empty, "This system has no zsh.");

    const expected: readonly string[] = [fixture.mark("A"), fixture.mark("P", `Home=${fixture.home}`)];

    const output: string = await fixture.runAsync(terminals, zsh, expected);

    assert.deepEqual(expected.map(t => output.includes(t)), [true, true], output.slice(-1_500));
  }, 20_000);
});
