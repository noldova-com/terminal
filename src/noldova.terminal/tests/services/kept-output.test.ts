/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Resources as ProtocolResources, TerminalShellKind, TerminalSize } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it, vi } from "vitest";

import type { ICommandRunner } from "../../src/interfaces/i-command-runner.ts";
import type { KeptText } from "../../src/models/kept-text.ts";
import { Resources } from "../../src/resources.ts";
import { KeptOutputFolder } from "../../src/services/kept-output-folder.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";
import { SessionRecorder } from "../fixtures/session-recorder.fixture.ts";

const NONCE: string = "n1";
const mark: (kind: string, value?: string) => string = (kind, value) => `\u001b]6973;${kind};${NONCE}${value === undefined ? "" : `;${value}`}\u0007`;
const prompt: string = `${mark("A")}$ ${mark("B")}`;
const command: (line: string, output: string, exitCode: number) => string = (line, output, exitCode) =>
  `${line}\r\n${mark("C", `Command=${line}`)}${output}${mark("D", String(exitCode))}${prompt}`;

describe("KeptOutput", () => {
  let folder: string;
  let isWanted: boolean;
  let logged: string[];

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "kept-output-"));
    isWanted = true;
    logged = [];
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  async function startAsync(): Promise<{ outputs: KeptOutputFolder; session: TerminalSession; process: FakePtyProcess; old: KeptText | null }> {
    const outputs: KeptOutputFolder = new KeptOutputFolder(folder, null, {} as ICommandRunner, "linux", () => isWanted, t => logged.push(t));
    await outputs.startAsync();
    const process: FakePtyProcess = new FakePtyProcess();
    const session: TerminalSession = new TerminalSession("s1", "bash", new TerminalSize(40, 10), process, NONCE, null, null, ProtocolResources.defaultStoredLimit,
      new SessionRecorder(), Resources.maximumAgentTextLength, TerminalShellKind.Bash, true);
    const opened = await outputs.openAsync("s1");
    assert.ok(opened);
    session.keepIn(opened.output, opened.old, "Closed.");
    return { outputs, session, process, old: opened.old };
  }

  async function stopAsync(session: TerminalSession): Promise<void> {
    await session.keepLastAsync();
    await session.disposeAsync();
  }

  async function screenAsync(session: TerminalSession): Promise<string> {
    return (await session.attachAsync("p1", [])).snapshot;
  }

  async function filesAsync(): Promise<string> {
    const names: string[] = (await readdir(folder)).filter(t => t !== ".ignore");
    return (await Promise.all(names.map(t => readFile(join(folder, t), "utf8")))).join("\n");
  }

  it("brings back the text with its colors and commands, says once that the shell is new, and leaves out what stands at the prompt", async () => {
    const first = await startAsync();
    first.process.emitData(prompt + command("ls", "\u001b[31mred\u001b[0m\r\n", 0) + command("false", "", 1) + "half typed");
    await stopAsync(first.session);
    assert.doesNotMatch(await filesAsync(), /half typed/u);

    for (let start: number = 0; start < 3; start++) {
      const next = await startAsync();
      next.process.emitData(prompt);
      const screen: string = await screenAsync(next.session);
      assert.equal(screen.split("Closed.").length, 2);
      assert.match(screen, /\u001b\[[^m]*31m[^r]*red|\u001b\[38;5;1mred/u);
      const listed = await next.session.listCommandsAsync();
      assert.deepEqual(listed.map(t => [t.text, t.exitCode, t.isRunning]), [["ls", 0, false], ["false", 1, false]]);
      assert.equal((await next.session.readCommandOutputAsync(listed[0]?.commandId ?? -1, 0)).text, "red");
      await stopAsync(next.session);
    }
    assert.deepEqual(logged, []);
  });

  it("brings back where each command's typed text stands, and finds it by the text in files that don't say it", async () => {
    const first = await startAsync();
    first.process.emitData(prompt + command("ls -a", "red\r\n", 0) + `echo 'a${mark("R")}\r\n> ${mark("F")}b'\r\n${mark("C", "Command=echo 'a")}a\r\nb\r\n${mark("D", "0")}${prompt}`);
    await stopAsync(first.session);
    const placesAsync = async (): Promise<unknown> => {
      const next = await startAsync();
      const { places } = await next.session.attachAsync("p1", []);
      await stopAsync(next.session);
      return places.map(t => [t.parts.map(u => [u.line, u.column]), t.rightPrompt]);
    };

    assert.deepEqual(await placesAsync(), [[[[0, 2]], null], [[[0, 2], [1, 2]], 9]]);
    for (const name of (await readdir(folder)).filter(t => t !== ".ignore")) {
      const text: string = await readFile(join(folder, name), "utf8");
      await writeFile(join(folder, name), text.replaceAll(/,"parts":\[(?:\[\d+,\d+\],?)*\]/gu, "").replaceAll(/,"rightPrompt":(?:\d+|null)/gu, ""));
    }
    assert.deepEqual(await placesAsync(), [[[[0, 2]], null], [[[0, 2]], null]]);
  });

  it("brings back a last command that printed nothing above a shell that went on through a crash", async () => {
    const first = await startAsync();
    first.process.emitData(prompt + command("one", "first\r\n", 0) + command("touch a", "", 0));
    await stopAsync(first.session);
    const second = await startAsync();
    second.process.emitData(prompt + command("two", "second\r\n", 0));
    await stopAsync(second.session);

    const above = KeptOutputFolder.aboveShell((await startAsync()).old);
    const session: TerminalSession = new TerminalSession("s2", "bash", new TerminalSize(40, 10), new FakePtyProcess(), NONCE, null, null,
      ProtocolResources.defaultStoredLimit, new SessionRecorder(), Resources.maximumAgentTextLength, TerminalShellKind.Bash, true);
    const outputs: KeptOutputFolder = new KeptOutputFolder(folder, null, {} as ICommandRunner, "linux", () => true, t => logged.push(t));
    await outputs.startAsync();
    const opened = await outputs.openAsync("s2");
    assert.ok(opened && above);
    const places: ReadonlyMap<number, number> = session.keepIn(opened.output, above.text, above.note);

    assert.deepEqual((await session.listCommandsAsync()).map(t => [t.text, t.exitCode, t.isRunning]), [["one", 0, false], ["touch a", 0, false]]);
    assert.equal((await session.attachAsync("p1", [])).places.length, 2);
    assert.ok(places.size > 0);
    await session.disposeAsync();
  });

  it("keeps lines far above the screen, once each and in order, over several restarts", async () => {
    const first = await startAsync();
    first.process.emitData(prompt + command("seq", Array.from({ length: 5_000 }, (_, t) => `line ${t}\r\n`).join(""), 0));
    await stopAsync(first.session);
    await stopAsync((await startAsync()).session);

    const { old, session } = await startAsync();

    const lines: string[] = (old?.records ?? []).flatMap(t => {
      const text: string = (t.line as { text: string } | undefined)?.text ?? "";
      return text.startsWith("line ") ? [text] : [];
    });
    assert.deepEqual(lines, Array.from({ length: 5_000 }, (_, t) => `line ${t}`));
    await session.disposeAsync();
  });

  it("keeps an SSH tab's text only while the person wants it, and another tab's in any case", async () => {
    let keepsRemote: boolean = false;
    const startRemoteAsync = async (): Promise<KeptOutputFolder> => {
      const outputs: KeptOutputFolder = new KeptOutputFolder(folder, null, {} as ICommandRunner, "linux", () => isWanted, t => logged.push(t), () => true, () => keepsRemote);
      await outputs.startAsync();
      return outputs;
    };
    const outputs: KeptOutputFolder = await startRemoteAsync();
    const remote = await outputs.openAsync("s1", true);
    const local = await outputs.openAsync("s2");
    assert.ok(remote && local);
    local.output.append("local text");

    remote.output.append("remote text");
    const off: string = await filesAsync();
    keepsRemote = true;
    remote.output.append("remote text");
    const on: string = await filesAsync();
    keepsRemote = false;
    await outputs.followSettingsAsync();
    const offAgain: string = await filesAsync();

    assert.deepEqual([off, on, offAgain].map(t => [t.includes("local text"), t.includes("remote text")]), [[true, false], [true, true], [true, false]]);

    keepsRemote = true;
    remote.output.append("remote text");
    keepsRemote = false;
    const next = await (await startRemoteAsync()).openAsync("s1", true);
    assert.deepEqual([next?.old, (await filesAsync()).includes("remote text")], [null, false]);
    isWanted = false;
    await outputs.followSettingsAsync();
    assert.equal(await filesAsync(), "");
  });

  it("makes no folder until the person wants text kept", async () => {
    const own: string = join(folder, "own");
    isWanted = false;
    const outputs: KeptOutputFolder = new KeptOutputFolder(own, null, {} as ICommandRunner, "linux", () => isWanted, t => logged.push(t));
    await outputs.startAsync();
    const opened = await outputs.openAsync("s1");
    assert.ok(opened);
    opened.output.append("before");
    await outputs.followSettingsAsync();
    assert.equal(existsSync(own), false);

    isWanted = true;
    await outputs.followSettingsAsync();
    opened.output.append("after");

    assert.deepEqual([(await readFile(join(own, `s1.${opened.output.number}.lines`), "utf8")), logged], ["after", []]);
  });

  it("says which command ran when the app closed, and after a crash has what was written last", async () => {
    const { session, process } = await startAsync();
    process.emitData(`${prompt}npm run dev\r\n${mark("C", "Command=npm run dev")}ready\r\n`);
    await vi.waitFor(async () => assert.match(await filesAsync(), /ready/u), { timeout: 20_000 });
    await session.disposeAsync();

    const next = await startAsync();

    assert.equal(next.old?.header.isClosed, false);
    assert.equal(next.old.header.running, "npm run dev");
    assert.match(await screenAsync(next.session), /ready/u);
    await next.session.disposeAsync();
  });

  it("keeps nothing of a command typed with a space before it, of a full-screen program and of a tab that was an admin's", async () => {
    const { session, process } = await startAsync();
    process.emitData(prompt + command("one", "first\r\n", 0) + command(" secret", `${"hidden\r\n".repeat(3_000)}`, 0) + command("vi", "\u001b[?1049hfullscreen\u001b[?1049l", 0) + command("two", "last\r\n", 0));
    await session.keepLastAsync();

    const text: string = await filesAsync();
    assert.match(text, /first[^]*last/u);
    assert.doesNotMatch(text, /secret|hidden|fullscreen/u);
    await session.disposeAsync();

    const admin = await startAsync();
    admin.session.restart(new FakePtyProcess(), NONCE, new TerminalSize(40, 10), true);
    await stopAsync(admin.session);
    assert.equal(await filesAsync(), "");
  });

  it("leaves nothing on disk at once after a clear, by the person or by a program, and hides on what a hidden command prints after it", async () => {
    const { session, process } = await startAsync();
    process.emitData(prompt + command("one", "first\r\n".repeat(4_000), 0));
    await screenAsync(session);
    assert.match(await filesAsync(), /first/u);
    process.emitData(`${command("two", "\u001b[H\u001b[2J\u001b[3J", 0)}`);
    await screenAsync(session);
    assert.equal(await filesAsync(), "");

    process.emitData(command("three", "third\r\n", 0));
    session.clear();
    await screenAsync(session);
    assert.equal(await filesAsync(), "");
    process.emitData(` hush\r\n${mark("C", "Command= hush")}before\r\n`);
    session.clear();
    process.emitData(`after\r\n${mark("D", "0")}${prompt}${command("four", "fourth\r\n", 0)}`);
    await session.keepLastAsync();
    const text: string = await filesAsync();
    assert.match(text, /fourth/u);
    assert.doesNotMatch(text, /first|third|hush|before|after/u);
    await session.disposeAsync();
  });

  it("puts what stood above a shell that survived a crash above its replayed output, once, also after a second crash", async () => {
    const first = await startAsync();
    first.process.emitData(prompt + command("one", "first\r\n", 0));
    await stopAsync(first.session);
    const second = await startAsync();
    const replay: string = prompt + command("two", "second\r\n", 0);
    second.process.emitData(replay);
    await second.session.keepLastAsync();
    await second.session.disposeAsync();

    for (let crash: number = 0; crash < 2; crash++) {
      const outputs: KeptOutputFolder = new KeptOutputFolder(folder, null, {} as ICommandRunner, "linux", () => true, t => logged.push(t));
      await outputs.startAsync();
      const process: FakePtyProcess = new FakePtyProcess();
      const session: TerminalSession = new TerminalSession("s1", "bash", new TerminalSize(40, 10), process, NONCE, null, null, ProtocolResources.defaultStoredLimit,
        new SessionRecorder(), Resources.maximumAgentTextLength, TerminalShellKind.Bash, true);
      const opened = await outputs.openAsync("s1");
      assert.ok(opened);
      const above = KeptOutputFolder.aboveShell(opened.old);
      assert.equal(above?.note, "Closed.");
      session.keepIn(opened.output, above.text, above.note);
      session.expectReplay(replay.length);
      process.emitData(replay);
      const screen: string = await screenAsync(session);
      assert.match(screen, /first[^]*Closed\.[^]*second/u);
      for (const word of ["first", "Closed.", "second"])
        assert.equal(screen.split(word).length, 2);
      assert.deepEqual((await session.listCommandsAsync()).map(t => t.text), ["one", "two"]);
      await stopAsync(session);
    }
  });

  it("writes nothing while a password is asked for", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { session, process } = await startAsync();
      process.emitData(prompt + command("one", "first\r\n", 0));
      await vi.waitFor(async () => assert.match(await filesAsync(), /first/u), { timeout: 20_000 });
      const before: string = await filesAsync();
      process.emitData(`login\r\n${mark("C", "Command=login")}Password: `);
      await vi.advanceTimersByTimeAsync(60_000);
      assert.equal(await filesAsync(), before);
      vi.useRealTimers();
      await stopAsync(session);

      assert.equal(await filesAsync(), before);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("removes everything when it's turned off, a closed tab's files, and those of tabs nobody knows; only this user can read the rest", async () => {
    const { outputs, session, process } = await startAsync();
    process.emitData(prompt + command("one", "first\r\n", 0));
    await session.keepLastAsync();
    if (globalThis.process.platform !== "win32") {
      assert.equal((await stat(folder)).mode & 0o777, 0o700);
      assert.equal((await stat(join(folder, "s1.screen"))).mode & 0o777, 0o600);
    }
    await writeFile(join(folder, "s2.screen"), "stray");
    outputs.keepOnly([]);
    assert.match(await filesAsync(), /first/u);
    assert.doesNotMatch(await filesAsync(), /stray/u);
    outputs.remove("s1");
    assert.equal(await filesAsync(), "");
    await session.disposeAsync();

    const next = await startAsync();
    next.process.emitData(prompt + command("one", "first\r\n".repeat(4_000), 0));
    await screenAsync(next.session);
    isWanted = false;
    next.outputs.removeAll();
    await stopAsync(next.session);
    assert.equal(await filesAsync(), "");
  });

  it("starts without old text when its files are damaged", async () => {
    const first = await startAsync();
    first.process.emitData(prompt + command("one", "first\r\n", 0));
    await stopAsync(first.session);
    await writeFile(join(folder, "s1.screen"), "{\"savedAt\":");

    const next = await startAsync();

    assert.equal(next.old, null);
    await next.session.disposeAsync();
  });
});
