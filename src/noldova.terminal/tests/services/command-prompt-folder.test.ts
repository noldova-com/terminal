/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { Resources as ProtocolResources, TerminalShellKind, TerminalSize, WindowsPty } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it, vi } from "vitest";

import { Resources } from "../../src/resources.ts";
import type { CommandPromptFolder } from "../../src/services/command-prompt-folder.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakeCommandPrompt } from "../fixtures/fake-command-prompt.fixture.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";
import { SessionRecorder } from "../fixtures/session-recorder.fixture.ts";

class FolderFixture {
  public readonly recorder: SessionRecorder = new SessionRecorder();
  public readonly network: Set<string> = new Set<string>();
  public readonly checked: string[] = [];
  public readonly session: TerminalSession;
  public process: FakePtyProcess = new FakePtyProcess();
  public prompt: FakeCommandPrompt = new FakeCommandPrompt(this.process, "C:\\work");
  public isCleanStart: boolean = true;
  public hold: Promise<void> | null = null;

  public constructor() {
    this.session = new TerminalSession("s1", Resources.cmdId, new TerminalSize(80, 24), this.process, null, new WindowsPty(26_100), null,
      ProtocolResources.defaultStoredLimit, this.recorder, Resources.maximumAgentTextLength, TerminalShellKind.CommandPrompt, true);
    this.session.followCommandPromptFolder(async t => {
      this.checked.push(t);
      await this.hold;
      return !this.network.has(t);
    });
  }

  public get folder(): CommandPromptFolder {
    const folder: CommandPromptFolder | null = this.session.commandPromptFolder;
    assert.ok(!Object.isNull(folder));
    return folder;
  }

  public get reported(): readonly string[] {
    return this.recorder.cwds.map(t => t.cwd);
  }

  public async startAsync(): Promise<void> {
    this.prompt.start();
    await this.settleAsync();
  }

  public async settleAsync(): Promise<void> {
    await vi.advanceTimersByTimeAsync(100);
  }

  public async sendAsync(...writes: readonly string[]): Promise<void> {
    for (const data of writes) {
      this.session.write(data, this.session.inputPeriod, true, true);
      await this.settleAsync();
    }
  }

  public typeMoveAsync(folder: string = "C:\\other"): Promise<string> {
    return this.folder.typeLineAsync(() => Promise.resolve(this.isCleanStart), () => this.session.hasExited,
      () => this.session.write(Resources.formatCommandPromptMove(folder), this.session.inputPeriod));
  }

  public async moveAsync(folder?: string): Promise<string> {
    const moving: Promise<string> = this.typeMoveAsync(folder);
    await vi.advanceTimersByTimeAsync(Resources.integrationWaitMilliseconds + 100);
    return moving;
  }

  public async waitAsync(): Promise<string | null> {
    const waiting: Promise<string | null> = this.folder.waitForFolderAsync(() => this.session.hasExited);
    await vi.advanceTimersByTimeAsync(Resources.folderChangeWaitMilliseconds + 100);
    return waiting;
  }
}

class Refusal {
  public readonly outcome: string;
  public readonly actAsync: (fixture: FolderFixture) => Promise<void>;

  public constructor(outcome: string, actAsync: (fixture: FolderFixture) => Promise<void>) {
    this.outcome = outcome;
    this.actAsync = actAsync;
  }
}

const MOVE: string = " cd /d \"C:\\other\"\r";
const ask: (prompt: FakeCommandPrompt) => void = t => t.print(`\r\n${t.folder}>`);

const REFUSALS: Readonly<Record<string, Refusal>> = {
  "a typed key": new Refusal("Input", t => t.sendAsync("d")),
  "a typed key that was deleted again": new Refusal("Input", t => t.sendAsync("dir\r", "d", "\b")),
  "the list of earlier lines, open": new Refusal("Input", t => t.sendAsync("dir\r", "\u001b[18~")),
  "a running program": new Refusal("Busy", async t => {
    t.prompt.programs.set("ping", () => {
      t.process.commandPromptFolder = null;
    });
    await t.sendAsync("ping\r");
  }),
  "text typed ahead while a program printed": new Refusal("Input", async t => {
    t.prompt.programs.set("ping", () => undefined);
    await t.sendAsync("ping\r", "x");
    t.prompt.print("Reply\r\n");
    t.prompt.finish();
    await t.settleAsync();
  }),
  "a batch file that asks like the prompt": new Refusal("Busy", async t => {
    t.prompt.programs.set("ask", ask);
    await t.sendAsync("ask\r");
  }),
  "a batch file that asks after setting its own title": new Refusal("Busy", async t => {
    t.prompt.programs.set("ask", prompt => {
      prompt.setTitle("Setup");
      ask(prompt);
    });
    await t.sendAsync("ask\r");
  }),
  "a batch file that asks twice": new Refusal("Busy", async t => {
    t.prompt.programs.set("ask", prompt => {
      prompt.onAnswer = () => ask(prompt);
      ask(prompt);
    });
    await t.sendAsync("ask\r", "yes\r");
  }),
  "a batch file that asks twice under its own title": new Refusal("Busy", async t => {
    t.prompt.programs.set("ask", prompt => {
      prompt.onAnswer = () => ask(prompt);
      prompt.setTitle("Setup");
      ask(prompt);
    });
    await t.sendAsync("ask\r", "yes\r");
  }),
  "a batch file that asks after a line that changed the title": new Refusal("Busy", async t => {
    t.prompt.programs.set("title x", prompt => {
      prompt.changeTitle("x");
      prompt.finish();
    }).set("ask", ask);
    await t.sendAsync("title x\r", "ask\r");
  }),
  "a line that changed the title, until the next one": new Refusal("Busy", async t => {
    t.prompt.programs.set("title x", prompt => {
      prompt.changeTitle("x");
      prompt.finish();
    });
    await t.sendAsync("title x\r");
  }),
  "a second Enter right behind a batch file that asks": new Refusal("Busy", async t => {
    t.prompt.programs.set("ask", ask);
    t.session.write("ask\r", t.session.inputPeriod, true, true);
    t.session.write("\r", t.session.inputPeriod, true, true);
    await t.settleAsync();
  }),
  "two lines pasted at once": new Refusal("Busy", async t => {
    t.prompt.programs.set("ask", ask);
    await t.sendAsync("dir\r", "dir\rask\r");
    await t.sendAsync("\r");
  }),
  "an unfinished second line": new Refusal("Input", t => t.sendAsync("dir\rdi")),
  "a start that may run a script which asks twice, answered with Enter alone": new Refusal("Busy", async t => {
    t.isCleanStart = false;
    await t.sendAsync("\r");
  }),
  "a prompt of the person's own": new Refusal("NoShell", async t => {
    t.prompt.programs.set("prompt $$", prompt => {
      prompt.text = "$";
      prompt.finish();
    });
    await t.sendAsync("prompt $$\r");
  }),
  "a prompt that hasn't come back yet": new Refusal("Busy", async t => {
    t.prompt.programs.set("slow", prompt => {
      prompt.setTitle("Command Prompt");
      prompt.print("\r\n");
    });
    await t.sendAsync("slow\r");
  }),
  "a background program that printed at the prompt": new Refusal("Busy", async t => {
    await t.sendAsync("dir\r");
    t.prompt.print("Done.\r\n");
    await t.settleAsync();
  }),
  "a full-screen program that set the title back": new Refusal("Busy", async t => {
    t.prompt.programs.set("edit", prompt => prompt.print("\u001b[?1049hC:\\work>\u001b]0;Command Prompt\u0007"));
    await t.sendAsync("edit\r");
  })
};

describe("CommandPromptFolder", () => {
  let fixture: FolderFixture;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    fixture = new FolderFixture();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await fixture.session.disposeAsync();
  });

  it("reports each new folder once, and none while a program runs", async () => {
    await fixture.startAsync();
    fixture.prompt.programs.set("ping", () => {
      fixture.process.commandPromptFolder = null;
    });

    await fixture.sendAsync("cd C:\\other\r", "dir\r", "ping\r");
    fixture.prompt.finish();
    await fixture.settleAsync();

    assert.deepEqual([fixture.reported, fixture.session.cwd, fixture.checked], [["C:\\work", "C:\\other"], "C:\\other", ["C:\\work", "C:\\other"]]);
    assert.equal(fixture.session.commands.cwd, null);
  });

  it("keeps the last local folder on a network folder, which it checks once, and reports the next local one", async () => {
    fixture.network.add("Z:\\share");
    await fixture.startAsync();

    await fixture.sendAsync("cd Z:\\share\r", "dir\r", "dir\r");
    const onShare: string | null = fixture.session.cwd;
    await fixture.sendAsync("cd C:\\work\r", "cd C:\\other\r");

    assert.deepEqual([onShare, fixture.reported, fixture.checked], ["C:\\work", ["C:\\work", "C:\\other"], ["C:\\work", "Z:\\share", "C:\\work", "C:\\other"]]);
  });

  it("reads once more after output that came during a read, so the last output has a read behind it", async () => {
    const first: PromiseWithResolvers<string | null> = Promise.withResolvers<string | null>();
    const read = vi.spyOn(fixture.process, "readCommandPromptFolderAsync").mockReturnValueOnce(first.promise);
    fixture.prompt.start();
    fixture.prompt.print("a");
    fixture.prompt.print("b");
    fixture.process.commandPromptFolder = "C:\\other";
    await fixture.settleAsync();
    const during: number = read.mock.calls.length;
    first.resolve("C:\\work");
    await fixture.settleAsync();

    assert.deepEqual([during, read.mock.calls.length, fixture.reported], [1, 2, ["C:\\work", "C:\\other"]]);
  });

  it("drops a read and a check from before a restart, and follows the new shell from its start", async () => {
    const check: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    fixture.hold = check.promise;
    await fixture.startAsync();
    const next: FakePtyProcess = new FakePtyProcess();
    fixture.session.restart(next, null, new TerminalSize(80, 24));
    check.resolve();
    await fixture.settleAsync();
    const afterRestart: readonly string[] = fixture.reported;

    new FakeCommandPrompt(next, "C:\\work").start();
    await fixture.settleAsync();

    assert.deepEqual([afterRestart, fixture.reported], [[], ["C:\\work"]]);
  });

  it("says once that the folder can't be read, and goes on", async () => {
    vi.spyOn(fixture.process, "readCommandPromptFolderAsync").mockRejectedValueOnce(new Error("no addon")).mockRejectedValueOnce(new Error("no addon"));
    await fixture.startAsync();
    fixture.prompt.print("a");
    await fixture.settleAsync();
    fixture.prompt.print("b");
    await fixture.settleAsync();

    assert.deepEqual([fixture.recorder.failures, fixture.reported], [["s1: no addon"], ["C:\\work"]]);
  });

  it("moves a fresh Command Prompt with a line of its own, and gives the folder it reached", async () => {
    await fixture.startAsync();

    const outcome: string = await fixture.moveAsync();

    assert.deepEqual([outcome, await fixture.waitAsync(), fixture.prompt.moves, fixture.reported], ["Typed", "C:\\other", [MOVE], ["C:\\work", "C:\\other"]]);
  });

  it("learns the shell's own title from its first line, also when it sent that title at its start, and after a restart that left the last shell's", async () => {
    await fixture.startAsync();
    await fixture.sendAsync("dir\r");
    const first: string = await fixture.moveAsync();
    const titled: FolderFixture = new FolderFixture();
    titled.prompt.setTitle("Command Prompt");
    await titled.startAsync();
    await titled.sendAsync("dir\r");
    const next: FakePtyProcess = new FakePtyProcess();
    fixture.session.restart(next, null, new TerminalSize(80, 24));
    fixture.prompt = new FakeCommandPrompt(next, "C:\\work");
    fixture.prompt.changeTitle("Other");
    await fixture.startAsync();
    fixture.isCleanStart = false;
    const fresh: string = await fixture.moveAsync();
    await fixture.sendAsync("dir\r");

    assert.deepEqual([first, fresh, await fixture.moveAsync(), await titled.moveAsync()], ["Typed", "Busy", "Typed", "Typed"]);
    await titled.session.disposeAsync();
  });

  it("waits for a fresh Command Prompt's first prompt, and types nothing when none comes in time or the terminal ends first", async () => {
    const moving: Promise<string> = fixture.typeMoveAsync();
    await fixture.settleAsync();
    const before: readonly string[] = [...fixture.process.writes];
    await fixture.startAsync();
    const outcome: string = await moving;
    const silent: FolderFixture = new FolderFixture();
    const ended: FolderFixture = new FolderFixture();
    const ending: Promise<string> = ended.typeMoveAsync();
    await ended.settleAsync();
    ended.process.exit(0);

    assert.deepEqual([before, outcome, await silent.moveAsync(), await ending, silent.process.writes, ended.process.writes], [[], "Typed", "Busy", "Ended", [], []]);
    await silent.session.disposeAsync();
    await ended.session.disposeAsync();
  });

  it("moves again after a move, after a line, after an Enter alone, and after its own answers to the pseudo console", async () => {
    await fixture.startAsync();
    fixture.isCleanStart = false;
    const outcomes: string[] = [];

    await fixture.sendAsync("dir\r");
    outcomes.push(await fixture.moveAsync(), await fixture.moveAsync("C:\\third"));
    await fixture.sendAsync("\r");
    fixture.session.write("\u001b[I", fixture.session.inputPeriod, false);
    outcomes.push(await fixture.moveAsync());

    assert.deepEqual([outcomes, fixture.prompt.folder], [["Typed", "Typed", "Typed"], "C:\\other"]);
  });

  it.each(Object.entries(REFUSALS))("types nothing after %s", async (_name, refusal) => {
    await fixture.startAsync();
    await refusal.actAsync(fixture);

    assert.deepEqual([await fixture.moveAsync(), fixture.prompt.moves], [refusal.outcome, []]);
  });

  it("knows the prompt again after the next line, once a batch file's questions are over", async () => {
    await fixture.startAsync();
    await REFUSALS["a batch file that asks twice under its own title"]?.actAsync(fixture);
    fixture.prompt.finish();
    await fixture.settleAsync();
    const before: string = await fixture.moveAsync();
    await fixture.sendAsync("dir\r");

    assert.deepEqual([before, await fixture.moveAsync(), fixture.prompt.moves], ["Busy", "Typed", [MOVE]]);
  });

  it("types nothing when a key comes while the folder is read, and reads again when output does", async () => {
    await fixture.startAsync();
    await fixture.sendAsync("dir\r");
    const reads: PromiseWithResolvers<string | null>[] = [Promise.withResolvers<string | null>(), Promise.withResolvers<string | null>()];
    const read = vi.spyOn(fixture.process, "readCommandPromptFolderAsync").mockImplementationOnce(() => reads[0]?.promise ?? Promise.resolve(null));
    const printed: Promise<string> = fixture.typeMoveAsync();
    fixture.prompt.setTitle("Command Prompt");
    reads[0]?.resolve("C:\\work");
    await fixture.settleAsync();
    const afterOutput: string = await printed;
    await fixture.waitAsync();
    read.mockImplementationOnce(() => reads[1]?.promise ?? Promise.resolve(null));
    const typed: Promise<string> = fixture.typeMoveAsync("C:\\third");
    fixture.session.write("x", fixture.session.inputPeriod, true, true);
    reads[1]?.resolve("C:\\other");
    await fixture.settleAsync();

    assert.deepEqual([afterOutput, await typed, fixture.prompt.moves], ["Typed", "Input", [MOVE]]);
  });

  it("gives up in time at a prompt whose output never rests", async () => {
    await fixture.startAsync();
    await fixture.sendAsync("dir\r");
    vi.spyOn(fixture.process, "readCommandPromptFolderAsync").mockImplementation(() => {
      queueMicrotask(() => fixture.prompt.setTitle("Command Prompt"));
      vi.setSystemTime(Date.now() + 100);
      return Promise.resolve("C:\\work");
    });

    assert.deepEqual([await fixture.moveAsync(), fixture.prompt.moves], ["Busy", []]);
    vi.restoreAllMocks();
  });

  it("gives the folder the shell stayed in when it refused the move, and none when a person's line, a restart or silence came instead", async () => {
    await fixture.startAsync();
    fixture.prompt.locked.add("C:\\other");
    await fixture.moveAsync();
    const stayed: string | null = await fixture.waitAsync();
    fixture.prompt.programs.set(MOVE.trimEnd(), () => undefined);
    await fixture.moveAsync();
    const silent: string | null = await fixture.waitAsync();
    const waitingOver: Promise<string | null> = fixture.folder.waitForFolderAsync(() => fixture.session.hasExited);
    await fixture.sendAsync("dir\r");
    const typedOver: string | null = await waitingOver;
    fixture.prompt.finish();
    await fixture.settleAsync();
    await fixture.sendAsync("dir\r");
    await fixture.moveAsync();
    const waiting: Promise<string | null> = fixture.waitAsync();
    fixture.session.restart(new FakePtyProcess(), null, new TerminalSize(80, 24));

    assert.deepEqual([stayed, silent, typedOver, await waiting], ["C:\\work", null, null, null]);
  });

  it("types nothing into the shell a restart started meanwhile", async () => {
    await fixture.startAsync();
    const moving: Promise<string> = fixture.typeMoveAsync();
    const next: FakePtyProcess = new FakePtyProcess();
    fixture.session.restart(next, null, new TerminalSize(80, 24));
    await fixture.settleAsync();

    assert.deepEqual([await moving, next.writes, fixture.prompt.moves], ["Ended", [], []]);
  });

  it("counts an empty write as nothing sent", async () => {
    await fixture.startAsync();
    fixture.session.write(String.empty, fixture.session.inputPeriod);

    assert.equal(await fixture.moveAsync(), "Typed");
  });
});
