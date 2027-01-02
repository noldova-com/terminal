/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it, vi } from "vitest";

import { ShellState } from "../../src/enums/shell-state.ts";
import type { KeptShell } from "../../src/models/kept-shell.ts";
import type { KeptRecord } from "../../src/models/kept-text.ts";
import type { ListedShell } from "../../src/models/listed-shells.ts";
import { SavedTerminal } from "../../src/models/saved-terminal.ts";
import type { ShellRecord } from "../../src/models/shell-record.ts";
import { ClearMark } from "../../src/services/clear-mark.ts";
import { KeptShells } from "../../src/services/kept-shells.ts";
import type { KeptTexts } from "../../src/services/kept-texts.ts";
import { SavedTerminals } from "../../src/services/saved-terminals.ts";
import { ShellRecords } from "../../src/services/shell-records.ts";
import { TextRemoval } from "../../src/services/text-removal.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";
import { FakePtySpawner } from "../fixtures/fake-pty-spawner.fixture.ts";
import { KeptTextsFixture } from "../fixtures/kept-texts.fixture.ts";
import { MemoryTerminalDatabase } from "../fixtures/memory-terminal-database.fixture.ts";

const recordOf = (text: string): KeptRecord => ({ line: { text, wrapped: false, runs: [{ length: text.length, foreground: -1, background: -1, style: 0 }] } });
const textOf = (record: KeptRecord): string => (record.line as { readonly text: string }).text;

class Fixture {
  public readonly spawner: FakePtySpawner = new FakePtySpawner();
  public readonly database: MemoryTerminalDatabase = new MemoryTerminalDatabase();
  public readonly released: string[] = [];
  public readonly messages: string[] = [];
  public readonly saved: SavedTerminals;
  public readonly rules: KeptTextsFixture = new KeptTextsFixture(this.database);
  public readonly texts: KeptTexts = this.rules.start();
  public readonly records: ShellRecords;
  public readonly kept: KeptShells;

  public constructor() {
    const log = { write: (t: string) => void this.messages.push(t) };
    this.saved = new SavedTerminals(this.database, log);
    this.records = new ShellRecords(this.database, this.texts.clears, log);
    this.kept = new KeptShells(this.spawner, this.records, this.texts, log, t => this.released.push(t));
  }

  /** Saves `text` as what the shell printed. */
  public write(shell: KeptShell, text: string): void {
    shell.output = this.texts.open(shell.record)!;
    shell.output.append(`${JSON.stringify(recordOf(text))}\n`, { piece: 0, row: 0 }, { piece: 1, row: 0 });
    shell.output.save({ isClosed: false, isRunning: false, running: null }, "", { piece: 1, row: 0 });
  }

  /** The ids of the shells whose text is saved. */
  public get withText(): readonly string[] {
    return (this.kept.list() ?? []).map(t => t.id).filter(t => this.texts.has(t));
  }

  /** A terminal whose shell runs and is confirmed by its host. */
  public async startAsync(terminalId: string = "s1"): Promise<KeptShell> {
    this.saved.save(new SavedTerminal(terminalId, "bash", "/work", false));
    const shell: KeptShell = this.kept.begin(terminalId, null)!;
    this.spawner.lasting.set(this.kept.start(shell, "nonce")!, new FakePtyProcess(7));
    await this.kept.startedAsync(shell);
    return shell;
  }

  public states(): readonly (readonly [ShellState, boolean])[] {
    return (this.kept.list() ?? []).map(t => [t.state, t.isClosed] as const);
  }
}

describe("KeptShells", () => {
  it("removes the text of a shell the person closed at once, and its record only once its terminal host confirmed the end", async () => {
    const fixture: Fixture = new Fixture();
    const shell: KeptShell = await fixture.startAsync();
    const { id }: ShellRecord = shell.record;
    fixture.write(shell, "one");
    const emptied: number = fixture.database.emptied;

    await fixture.kept.closeAsync("s1", shell, true, () => Promise.resolve(false));
    assert.deepEqual([fixture.states(), fixture.rules.content, fixture.released, fixture.database.emptied], [[[ShellState.Living, true]], "", [], emptied + 1]);

    fixture.spawner.ended.add(shell.record.key);
    assert.equal(await fixture.kept.hasEndedAsync(shell), true);
    assert.deepEqual([fixture.states(), fixture.released], [[], [id]]);
  });

  it("asks the terminal host when the shell's own connection couldn't end it, and keeps all of it when neither can", async () => {
    const fixture: Fixture = new Fixture();
    const shell: KeptShell = await fixture.startAsync();
    fixture.write(shell, "one");
    const failAsync = (): Promise<boolean> => Promise.reject(new Error("no connection"));

    fixture.spawner.forgetFailure = new Error("no answer");
    await assert.rejects(fixture.kept.endAsync(shell, failAsync), /no connection/u);
    assert.deepEqual([fixture.states(), shell.livesOn, fixture.messages], [[[ShellState.Living, false]], true, ["Terminal s1's kept shell could not be let go: no answer"]]);

    fixture.spawner.forgetFailure = null;
    assert.equal(await fixture.kept.endAsync(shell, failAsync), true);
    assert.deepEqual([fixture.states(), shell.livesOn, fixture.withText, fixture.spawner.lasting.size], [[[ShellState.Over, false]], false, [shell.record.id], 0]);
  });

  it("changes nothing of a shell when another terminal host answers, whatever that one says", async () => {
    const fixture: Fixture = new Fixture();
    const shell: KeptShell = await fixture.startAsync();
    fixture.write(shell, "one");
    const before: readonly ShellRecord[] | null = fixture.kept.list();
    fixture.spawner.hostId = "other";
    fixture.spawner.mayOthersRun = true;
    fixture.spawner.lasting.clear();

    await fixture.kept.askAsync();
    assert.equal(await fixture.kept.hasEndedAsync(shell), false);
    assert.equal(await fixture.kept.endAsync(shell, () => Promise.resolve(false)), false);
    assert.equal(await fixture.kept.endLeftAsync(shell.record, "host"), false);
    await assert.rejects(fixture.kept.attachAsync(before![0]!, fixture.saved.list()[0]!, { hostId: "host", shells: [], mayOthersRun: true }), /another terminal host/u);

    assert.deepEqual([fixture.kept.list(), fixture.released, fixture.withText], [before, [], [shell.record.id]]);
  });

  it("counts no shell as gone while its start is under way, and no other answer than one asked for after it", async () => {
    const fixture: Fixture = new Fixture();
    fixture.saved.save(new SavedTerminal("s1", "bash", "/work", false));
    const shell: KeptShell = fixture.kept.begin("s1", null)!;
    assert.deepEqual(fixture.states(), [[ShellState.Over, false]]);
    const key: string | null = fixture.kept.start(shell, "nonce");
    assert.ok(!Object.isNull(key));

    await fixture.kept.askAsync();
    assert.deepEqual(fixture.states(), [[ShellState.Pending, false]]);
    fixture.spawner.listFailure = new Error("no answer");
    await fixture.kept.startedAsync(shell);
    assert.deepEqual([fixture.states(), shell.hostId], [[[ShellState.Pending, false]], null]);

    // The start failed, so nobody has it.
    fixture.spawner.listFailure = null;
    await fixture.kept.askAsync();
    assert.deepEqual([fixture.states(), shell.livesOn], [[[ShellState.Over, false]], false]);
  });

  it("counts no shell as gone by an answer asked for before it started", async () => {
    const fixture: Fixture = new Fixture();
    fixture.saved.save(new SavedTerminal("s1", "bash", "/work", false));
    const shell: KeptShell = fixture.kept.begin("s1", null)!;
    const answer: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    const requested: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    const listAsync = fixture.spawner.listLastingAsync.bind(fixture.spawner);
    fixture.spawner.listLastingAsync = async () => {
      const listed = await listAsync();
      requested.resolve();
      await answer.promise;
      return listed;
    };

    const asking: Promise<unknown> = fixture.kept.askAsync();
    await requested.promise;
    fixture.spawner.lasting.set(fixture.kept.start(shell, "nonce")!, new FakePtyProcess(7));
    const started: Promise<void> = fixture.kept.startedAsync(shell);
    answer.resolve();
    await asking;
    assert.deepEqual(fixture.states(), [[ShellState.Pending, false]]);

    await started;
    assert.deepEqual([fixture.states(), shell.hostId, shell.livesOn], [[[ShellState.Living, false]], "host", true]);
  });

  it("lets a shell live on only when that was written before its start", async () => {
    const fixture: Fixture = new Fixture();
    fixture.saved.save(new SavedTerminal("s1", "bash", "/work", false));
    const shell: KeptShell = fixture.kept.begin("s1", null)!;
    fixture.database.run("DROP TABLE shells");

    assert.deepEqual([fixture.kept.start(shell, "nonce"), shell.livesOn, fixture.kept.begin("s1", shell)], [null, false, null]);
    // Who can't read the records doesn't know that there is none.
    assert.equal(fixture.kept.list(), null);
    await fixture.kept.closeAsync("s1", shell, true, () => Promise.resolve(true));
  });

  it("leaves the text of a shell with its record, also when that can't be let go of as the next shell of its tab starts", async () => {
    for (const isLetGo of [true, false]) {
      const fixture: Fixture = new Fixture();
      const before: KeptShell = await fixture.startAsync();
      fixture.write(before, "one");
      // Where its host isn't the one it was, nobody may write its record.
      if (!isLetGo)
        before.hostId = "other";

      const next: KeptShell | null = fixture.kept.begin("s1", before);

      assert.deepEqual([next?.output, fixture.states()], [null, [[ShellState.Living, isLetGo], ...isLetGo ? [[ShellState.Over, false]] : [], [ShellState.Over, false]]]);
      assert.deepEqual(fixture.withText.map(t => fixture.texts.read(t)?.records), [[recordOf("one")]]);
      assert.equal(fixture.withText[0] === before.record.id, !isLetGo);
    }
  });

  it("removes every text of a tab when the person clears it, and the records of its shells that ended, but not that of one that may still run", async () => {
    const fixture: Fixture = new Fixture();
    const shells: readonly KeptShell[] = [await fixture.startAsync(), await fixture.startAsync(), await fixture.startAsync()];
    await fixture.kept.endAsync(shells[0]!, () => Promise.resolve(true));

    for (const shell of shells)
      fixture.write(shell, "one");
    const emptied: number = fixture.database.emptied;
    assert.equal(fixture.kept.clear("s1", shells[2]!, "mark"), true);

    assert.deepEqual([fixture.rules.content, fixture.database.emptied, fixture.kept.list()?.map(t => [t.id, t.place.number])], ["", emptied + 1, [[shells[1]!.record.id, 2], [shells[2]!.record.id, 4]]]);

    // What the shell prints once its terminal is empty is kept as before.
    const { output } = shells[2]!;
    const save = (text: string): void => {
      output?.append(`${JSON.stringify(recordOf(text))}\n`, { piece: 0, row: 0 }, { piece: 1, row: 0 });
      output?.save({ isClosed: false, isRunning: false, running: null }, "", { piece: 1, row: 0 });
    };
    save("late");
    assert.deepEqual(fixture.withText, []);
    output?.clear(true);
    save("new");
    assert.deepEqual(fixture.texts.read(shells[2]!.record.id)?.records.map(t => textOf(t)), ["new"]);
  });

  it("remembers no shell that is gone", async () => {
    const fixture: Fixture = new Fixture();
    let shell: KeptShell = await fixture.startAsync();
    for (let index: number = 0; index < 5; index++) {
      await fixture.kept.endAsync(shell, () => Promise.resolve(true));
      shell = fixture.kept.begin("s1", shell)!;
      fixture.spawner.lasting.set(fixture.kept.start(shell, "nonce")!, new FakePtyProcess(7));
      await fixture.kept.startedAsync(shell);
    }

    const shells = Reflect.get(fixture.kept, "shells") as ReadonlyMap<string, KeptShell>;
    assert.deepEqual([...shells.keys()], [shell.record.id]);

    await fixture.kept.endAsync(shell, () => Promise.resolve(true));
    await fixture.kept.closeAsync("s2", await fixture.startAsync("s2"), true, () => Promise.resolve(true));
    await fixture.startAsync("s3");
    fixture.spawner.lasting.clear();
    await fixture.kept.askAsync();
    assert.equal(shells.size, 0);
  });

  it("names a shell of the terminal host that no record knows, and lets it go with the answer's host", async () => {
    const fixture: Fixture = new Fixture();
    await fixture.startAsync();
    fixture.spawner.lasting.set("stray", new FakePtyProcess(8));
    const answer = await fixture.kept.askAsync();
    const [stray] = KeptShells.withoutRecord(fixture.kept.list() ?? [], answer);
    assert.equal(stray?.key, "stray");

    assert.equal(await fixture.kept.endUnknownAsync(stray!, answer, true), false);
    assert.deepEqual([fixture.released, fixture.spawner.lasting.size], [[], 2]);
    assert.equal(await fixture.kept.endUnknownAsync(stray!, answer), true);
    assert.deepEqual([fixture.released, fixture.spawner.lasting.size], [["stray"], 1]);
  });

  it("attaches no shell whose place can't be written, and keeps its record", async () => {
    const fixture: Fixture = new Fixture();
    const shell: KeptShell = await fixture.startAsync();
    const before: readonly ShellRecord[] | null = fixture.kept.list();
    const answer = await fixture.kept.askAsync();

    await assert.rejects(fixture.kept.attachAsync(shell.record, new SavedTerminal("gone", "bash", "/work", false), answer), /could not be written/u);

    assert.deepEqual([fixture.kept.list(), fixture.spawner.lasting.size], [before, 1]);
  });

  it("finishes one question about a shell before the next one starts, also when the one before failed", async () => {
    const fixture: Fixture = new Fixture();
    const [first, second]: readonly KeptShell[] = [await fixture.startAsync("s1"), await fixture.startAsync("s2")];
    assert.equal(fixture.kept.isBusy(first!.record), true, "its start isn't over");
    for (const shell of [first!, second!])
      shell.isNew = false;
    const answer: PromiseWithResolvers<boolean> = Promise.withResolvers<boolean>();
    const asked: string[] = [];
    fixture.spawner.forgetAsync = (key, _hostId, onlyEnded) => {
      asked.push(`${key === first?.record.key ? "s1" : "s2"} ${onlyEnded === true ? "if it ended" : "in any case"}`);
      return asked.length === 1 ? answer.promise : Promise.resolve(true);
    };

    const before: Promise<boolean> = fixture.kept.hasEndedAsync(first!);
    const after: Promise<boolean> = fixture.kept.endLeftAsync(first!.record, "host");
    assert.deepEqual([fixture.kept.isBusy(first!.record), fixture.kept.isBusy(second!.record)], [true, false]);
    await fixture.kept.endLeftAsync(second!.record, "host");
    assert.deepEqual(asked, ["s1 if it ended", "s2 in any case"]);
    answer.reject(new Error("no answer"));

    assert.deepEqual([await before, await after, asked.at(-1), fixture.kept.isBusy(first!.record)], [false, true, "s1 in any case", false]);
  });

  /** Shells of one tab, each with a text of its own name. Those in `uncertain` still may run. */
  async function shellsAsync(fixture: Fixture, names: string, uncertain: string = ""): Promise<readonly KeptShell[]> {
    const shells: KeptShell[] = [];
    for (const name of names) {
      const shell: KeptShell = await fixture.startAsync();
      fixture.write(shell, name);
      shell.output?.close();
      if (!uncertain.includes(name))
        await fixture.kept.endAsync(shell, () => Promise.resolve(true));
      shells.push(shell);
    }
    return shells;
  }

  const tabOf = (fixture: Fixture) => KeptShells.ofTerminal(fixture.saved.list()[0]!, fixture.kept.list()!, null);

  it("shows above a shell that lives on only what came before it", async () => {
    const fixture: Fixture = new Fixture();
    const shells: readonly KeptShell[] = await shellsAsync(fixture, "abcd", "c");

    assert.deepEqual(fixture.kept.readOlder("s1", tabOf(fixture), shells[2]!.record).text?.records, [recordOf("a"), recordOf("b")]);
    assert.deepEqual(fixture.kept.readOlder("s1", tabOf(fixture)).text?.records, [recordOf("d")]);
    await fixture.kept.endAsync(shells[2]!, () => Promise.resolve(true));
    assert.deepEqual(fixture.kept.readOlder("s1", tabOf(fixture)).text?.records.map(t => textOf(t)).join(""), "abcd");
  });

  it.each([["abc", "", "abc"], ["abc", "a", "bc"], ["abcde", "ac", "de"], ["abc", "c", ""], ["abc", "b", "c"]])(
    "joins of the texts %s, where %s may still run, only %s", async (names, uncertain, joined) => {
      const fixture: Fixture = new Fixture();
      const shells: readonly KeptShell[] = await shellsAsync(fixture, names, uncertain);

      const { text } = fixture.kept.readOlder("s1", tabOf(fixture));

      assert.equal((text?.records ?? []).map(t => textOf(t)).join(""), joined);
      assert.deepEqual(fixture.withText, shells.map(t => t.record.id));
    });

  it.each(["may still run", "can't be read"])("shows of four texts only those after the second one while that %s, and all four in order after it", async why => {
    const fixture: Fixture = new Fixture();
    const [, second] = await shellsAsync(fixture, "abcd", why === "may still run" ? "b" : "");
    const textId: string = fixture.texts.idOf(second!.record.id)!;
    const join = (): string => (fixture.kept.readOlder("s1", tabOf(fixture)).text?.records ?? []).map(t => textOf(t)).join("");
    let reads: number = 0;
    const { database } = fixture;
    const read = database.readAll.bind(database);
    if (why === "can't be read")
      database.readAll = (statement, ...values) => {
        if (statement.startsWith("SELECT records FROM lines") && values[0] === textId && ++reads <= 2)
          throw new Error("disk I/O error");
        return read(statement, ...values);
      };

    assert.deepEqual([join(), join(), fixture.withText.length], ["cd", "cd", 4]);
    if (why === "may still run")
      await fixture.kept.endAsync(second!, () => Promise.resolve(true));
    assert.deepEqual([join(), fixture.withText.length], ["abcd", 4]);
  });

  it("removes every text when the person clears the tab while one of its shells may still run, and brings none back as that one ends", async () => {
    const fixture: Fixture = new Fixture();
    const [, second] = await shellsAsync(fixture, "abcd", "b");

    assert.equal(fixture.kept.clear("s1", null, ""), true);
    assert.deepEqual([fixture.rules.content, fixture.states()], ["", [[ShellState.Living, false]]]);

    await fixture.kept.endAsync(second!, () => Promise.resolve(true));
    assert.deepEqual([fixture.rules.content, fixture.kept.readOlder("s1", tabOf(fixture)).text], ["", null]);
  });

  it("says that a text waits behind a shell that may still run, its own or an older one, and not where nothing is saved", async () => {
    const fixture: Fixture = new Fixture();
    const shells: readonly KeptShell[] = await shellsAsync(fixture, "abc", "b");
    const readWaiting = (): readonly unknown[] => [fixture.kept.readOlder("s1", tabOf(fixture)).isWaiting, (fixture.kept.readOlder("s1", tabOf(fixture)).text?.records ?? []).map(t => textOf(t)).join("")];
    const clear = (index: number): number => fixture.database.transaction(() => TextRemoval.remove(fixture.database, "Cleared", [fixture.texts.idOf(shells[index]!.record.id)!]));

    assert.deepEqual(readWaiting(), [true, "c"]);
    clear(1);
    assert.deepEqual(readWaiting(), [true, "c"]);
    clear(0);
    assert.deepEqual(readWaiting(), [false, "c"]);
  });

  it("joins no text that is older than one that can't be read, and leaves both as they are", async () => {
    const fixture: Fixture = new Fixture();
    const shells: readonly KeptShell[] = await shellsAsync(fixture, "abc");
    fixture.database.run("INSERT INTO lines (text_id, bytes, records) SELECT text_id, 1, '{' FROM shells WHERE id = ?", shells[1]!.record.id);

    const { text } = fixture.kept.readOlder("s1", tabOf(fixture));

    assert.deepEqual([text?.records, fixture.withText.length, fixture.messages.length], [[recordOf("c")], 3, 1]);
  });

  it("shows and removes none of the older texts when the records can't be read", async () => {
    const fixture: Fixture = new Fixture();
    await shellsAsync(fixture, "abc");
    const tab = tabOf(fixture);
    fixture.database.onStep = t => {
      if (t.startsWith("SELECT"))
        throw new Error("disk I/O error");
    };

    assert.deepEqual(fixture.kept.readOlder("s1", tab), { text: null, isRemote: false, isWaiting: false });
    fixture.database.onStep = () => undefined;
    assert.equal(fixture.withText.length, 3);
  });

  it("removes the older shells of a tab whose text the settings no longer keep, and those that printed nothing", async () => {
    const fixture: Fixture = new Fixture();
    const [, second] = await shellsAsync(fixture, "ab");
    fixture.database.transaction(() => TextRemoval.remove(fixture.database, "Cleared", [fixture.texts.idOf(second!.record.id)!]));
    assert.deepEqual(fixture.kept.readOlder("s1", tabOf(fixture)).text?.records, [recordOf("a")]);
    assert.equal(fixture.states().length, 1);

    fixture.rules.wants = false;
    assert.deepEqual(fixture.kept.readOlder("s1", tabOf(fixture)), { text: null, isRemote: false, isWaiting: false });
    assert.deepEqual(fixture.states(), []);
  });

  it("removes what came from another machine when the settings no longer keep that, whatever shell the tab opens with now, and keeps the rest", async () => {
    const fixture: Fixture = new Fixture();
    const [first] = await shellsAsync(fixture, "abc");
    fixture.database.run("UPDATE shells SET is_remote = 1 WHERE id = ?", first!.record.id);
    fixture.rules.wantsRemote = false;

    assert.deepEqual(fixture.kept.readOlder("s1", tabOf(fixture)).text?.records, [recordOf("b"), recordOf("c")]);
    assert.equal(fixture.states().length, 2);
  });

  it("moves a shell to another tab only with what a clear of its old one left, also while that couldn't be written, and the older texts in their order", async () => {
    for (const isCleared of [true, false]) {
      const fixture: Fixture = new Fixture();
      const older: KeptShell = await fixture.startAsync();
      fixture.write(older, "older");
      await fixture.kept.endAsync(older, () => Promise.resolve(true));
      const shell: KeptShell = await fixture.startAsync();
      fixture.write(shell, "one");
      fixture.kept.open(shell);
      // The other tab was cleared later than anything here was printed.
      assert.equal(fixture.kept.clear("s2", await fixture.startAsync("s2"), "mark"), true);
      const attachAsync = async (): Promise<unknown> =>
        fixture.kept.attachAsync(fixture.kept.list()!.find(t => t.id === shell.record.id)!, fixture.saved.list().find(t => t.sessionId === "s2")!, await fixture.kept.askAsync());
      if (isCleared) {
        fixture.database.onStep = t => {
          if (t.startsWith("UPDATE terminals SET cleared_number"))
            throw new Error("disk I/O error");
        };
        shell.output!.clear(false);
        const before: string = fixture.rules.content;
        await assert.rejects(attachAsync(), /could not be written/u);
        assert.deepEqual([fixture.rules.content, before.includes("one"), fixture.withText, fixture.kept.list()!.filter(t => t.terminalId === "s1").length], [before, true, [], 2]);
        fixture.database.onStep = () => undefined;
      }
      await attachAsync();

      // As the next run of the app finds it.
      const texts: KeptTexts = fixture.rules.start();
      const shown = fixture.kept.list()!.filter(t => t.terminalId === "s2" && texts.has(t.id)).map(t => texts.read(t.id)!.records.map(textOf));
      assert.deepEqual([shown, fixture.rules.content.includes("one")], [isCleared ? [] : [["older"], ["one"]], !isCleared]);
    }
  });

  /** A tab with two shells that run, each with a text, and a program's clear in the newer one that can't be saved while `isFailing`. */
  async function startTwoAsync(): Promise<{ readonly fixture: Fixture; readonly older: KeptShell; readonly newer: KeptShell; fail(isFailing: boolean): void; clear(): void }> {
    const fixture: Fixture = new Fixture();
    const older: KeptShell = await fixture.startAsync();
    fixture.write(older, "older");
    const newer: KeptShell = await fixture.startAsync();
    fixture.write(newer, "newer");
    return {
      fixture, older, newer,
      fail: isFailing => {
        fixture.database.onStep = t => {
          if (isFailing && t.startsWith("UPDATE terminals SET cleared_number"))
            throw new Error("disk I/O error");
        };
      },
      clear: () => newer.output!.clear(false)
    };
  }

  /** What the clear can come into the middle of. All others are over at once. */
  const waiting: readonly string[] = ["a move to another tab", "a closed window"];
  const operations: Readonly<Record<string, (fixture: Fixture, older: KeptShell, newer: KeptShell, duringAsync: () => Promise<void>) => Promise<unknown>>> = {
    "a save": (_, older) => {
      older.output!.append(`${JSON.stringify(recordOf("more"))}\n`, { piece: 1, row: 0 }, { piece: 2, row: 0 });
      return Promise.resolve(older.output!.save({ isClosed: false, isRunning: false, running: null }, "", { piece: 2, row: 0 }));
    },
    "a save behind the clear": (_, __, newer) => {
      newer.output!.append(`${JSON.stringify(recordOf("more"))}\n`, { piece: 1, row: 0 }, { piece: 2, row: 0 });
      return Promise.resolve(newer.output!.save({ isClosed: false, isRunning: false, running: null }, "", { piece: 2, row: 0 }));
    },
    "a clear of the older shell": (_, older) => Promise.resolve(older.output!.clear(false)),
    "a clear by the person": (fixture, _, newer) => Promise.resolve(fixture.kept.clear("s1", newer, "mark")),
    "a restart": (fixture, _, newer) => Promise.resolve(fixture.kept.begin("s1", newer)),
    "a move to another tab": async (fixture, older, _, duringAsync) => {
      fixture.saved.save(new SavedTerminal("s2", "bash", "/work", false));
      const answer = await fixture.kept.askAsync();
      const attach = fixture.spawner.attachAsync.bind(fixture.spawner);
      fixture.spawner.attachAsync = async (...args) => {
        await duringAsync();
        return await attach(...args);
      };
      try {
        await fixture.kept.attachAsync(fixture.kept.list()!.find(t => t.id === older.record.id)!, fixture.saved.list().find(t => t.sessionId === "s2")!, answer);
      }
      catch (error: unknown) {
        assert.match(String(error), /could not be written/u);
      }
      finally {
        fixture.spawner.attachAsync = attach;
      }
    },
    "a closed window": (fixture, _, newer, duringAsync) => fixture.kept.closeAsync("s1", newer, false, async () => {
      await duringAsync();
      return false;
    })
  };

  it.each(Object.keys(operations).filter(t => t !== "a save behind the clear").flatMap(t => ["before", ...waiting.includes(t) ? ["during"] : [], "after"].map(u => [t, u] as const)))(
    "shows nothing from before a clear that couldn't be saved at first, in any tab and any later run, when %s comes and the clear fails %s it", async (what, when) => {
      const { fixture, older, newer, fail, clear } = await startTwoAsync();
      let hasCleared: boolean = false;
      const clearOnce = (): void => {
        if (!hasCleared)
          clear();
        hasCleared = true;
      };
      const run = (duringAsync: () => Promise<void> = () => Promise.resolve()): Promise<unknown> => operations[what]!(fixture, older, newer, duringAsync);
      fail(true);
      if (when === "before")
        clearOnce();
      await run(() => {
        if (when === "during")
          clearOnce();
        return Promise.resolve();
      });
      assert.equal(hasCleared, when !== "after");
      clearOnce();
      const isMoved: boolean = fixture.kept.list()!.some(t => t.id === older.record.id && t.terminalId === "s2");
      assert.equal(isMoved, what.includes("move") && when === "after");

      fail(false);
      await run();
      fixture.texts.tryAgain();
      fixture.texts.tryAgain();
      assert.equal(fixture.texts.clears.isWaiting("s1"), false);
      const texts: KeptTexts = fixture.rules.start();
      const shown = fixture.kept.list()!.filter(t => texts.has(t.id)).flatMap(t => texts.read(t.id)!.records.map(textOf));
      // What was moved before the clear is of the other tab, which nobody cleared.
      assert.deepEqual([shown, fixture.rules.content.includes("newer")], [isMoved ? ["older"] : [], false]);
    });

  it("does nothing of an operation whose clear can't be saved with it, but starts the next shell of a restart on its own", async () => {
    for (const what of ["a restart", "a move to another tab", "a closed window", "a save", "a save behind the clear"]) {
      const { fixture, older, newer, fail, clear } = await startTwoAsync();
      fixture.saved.save(new SavedTerminal("s2", "bash", "/work", false));
      fail(true);
      clear();
      const readAll = (): Record<string, readonly Record<string, unknown>[]> =>
        Object.fromEntries(["terminals", "shells", "lines", "screens", "removals"].map(t => [t, fixture.database.readAll(`SELECT * FROM ${t} ORDER BY 1`)]));
      const before = readAll();
      await operations[what]!(fixture, older, newer, () => Promise.resolve());
      const after = readAll();
      if (what === "a restart") {
        // That shell is of its own, with a number above the clear, and the tab shows it. The one before it stays as it was.
        const started = after["shells"]!.filter(t => t["id"] !== older.record.id && t["id"] !== newer.record.id);
        assert.deepEqual([started.length, started[0]!["terminal_id"], Number(started[0]!["position"]) > newer.record.place.number], [1, "s1", true]);
        assert.equal(after["terminals"]!.find(t => t["session_id"] === "s1")!["shown_shell"], started[0]!["id"]);
        after["shells"] = after["shells"]!.filter(t => t !== started[0]);
        after["terminals"] = after["terminals"]!.map(t => t["shown_shell"] === started[0]!["id"] ? { ...t, shown_shell: newer.record.id } : t);
        before["terminals"] = before["terminals"]!.map(t => ({ ...t }));
        after["terminals"] = after["terminals"].map(t => ({ ...t }));
      }
      assert.deepEqual(after, before, what);
    }
  });

  it("loses nothing that a shell prints behind its own clear, when that is the first thing to save of it and can't be saved at once", async () => {
    const fixture: Fixture = new Fixture();
    fixture.write(await fixture.startAsync(), "older");
    const shell: KeptShell = await fixture.startAsync();
    fixture.kept.open(shell);
    fixture.database.onStep = t => {
      if (t.startsWith("UPDATE terminals SET cleared_number"))
        throw new Error("disk I/O error");
    };
    shell.output!.clear(false);
    const save = (): boolean => shell.output!.save({ isClosed: false, isRunning: false, running: null }, `${JSON.stringify(recordOf("after"))}\n`, { piece: 1, row: 0 });
    assert.deepEqual([save(), fixture.rules.content.includes("older"), fixture.rules.content.includes("after")], [false, true, false]);
    fixture.database.onStep = () => undefined;
    assert.equal(save(), true);
    fixture.texts.tryAgain();

    const texts: KeptTexts = fixture.rules.start();
    assert.deepEqual([fixture.kept.list()!.filter(t => texts.has(t.id)).flatMap(t => texts.read(t.id)!.records.map(textOf)), fixture.rules.content.includes("older")], [["after"], false]);
  });

  it.each([true, false])("attaches a shell without what was cleared while its terminal host was asked, whether the clear could be saved then: %s", async isSaved => {
    const { fixture, older, fail, clear } = await startTwoAsync();
    fixture.saved.save(new SavedTerminal("s2", "bash", "/work", false));
    const answer = await fixture.kept.askAsync();
    fixture.spawner.replay = "older";
    const attach = fixture.spawner.attachAsync.bind(fixture.spawner);
    fixture.spawner.attachAsync = (...args) => {
      fail(!isSaved);
      clear();
      fail(false);
      return attach(...args);
    };
    const taken = await fixture.kept.attachAsync(fixture.kept.list()!.find(t => t.id === older.record.id)!, fixture.saved.list().find(t => t.sessionId === "s2")!, answer);
    assert.deepEqual([taken!.attached.replay, taken!.attached.discarded, taken!.shell.record.terminalId, fixture.texts.clears.isWaiting("s1"), fixture.rules.content], ["", "older", "s2", false, ""]);

    // Nor the next time it's attached.
    fixture.spawner.attachAsync = attach;
    const again = await fixture.kept.attachAsync(fixture.kept.list()!.find(t => t.id === older.record.id)!, fixture.saved.list().find(t => t.sessionId === "s2")!, answer);
    assert.deepEqual([again!.attached.replay, again!.attached.discarded], ["", "older"]);
  });

  it.each(["right after it", "only as the app ends"])("brings no closed tab back whose close couldn't be saved with a clear that waited, when the disk works again %s", async when => {
    const { fixture, older, newer, fail, clear } = await startTwoAsync();
    fail(true);
    clear();
    const forget = fixture.records.forgetTerminal.bind(fixture.records);
    fixture.records.forgetTerminal = (...args) => {
      const forgotten = forget(...args);
      if (when.startsWith("right"))
        fail(false);
      return forgotten;
    };
    await fixture.kept.closeAsync("s1", newer, true, () => Promise.resolve(true));
    if (when.startsWith("only")) {
      assert.deepEqual([fixture.saved.list().length, fixture.rules.content.includes("newer")], [1, true]);
      fail(false);
      fixture.kept.tryAgain();
    }
    assert.deepEqual([fixture.saved.list(), fixture.kept.list()!.map(t => t.id), fixture.rules.content, fixture.texts.clears.isWaiting("s1")], [[], [older.record.id], "", false]);
  });

  it("ends the shell of a closed tab that wasn't open", async () => {
    const fixture: Fixture = new Fixture();
    const { record }: KeptShell = await fixture.startAsync();

    await fixture.kept.closeLeftAsync(fixture.saved.list()[0]!, "host");

    assert.deepEqual([fixture.spawner.forgotten, fixture.saved.list(), fixture.kept.list()], [[record.key], [], []]);
  });

  it("ends the shell of a closed tab that wasn't open, also when the close is saved only later", async () => {
    const fixture: Fixture = new Fixture();
    const { record }: KeptShell = await fixture.startAsync();
    const isFailing: { now: boolean } = { now: true };
    fixture.database.onStep = t => {
      if (isFailing.now && t.startsWith("DELETE FROM terminals"))
        throw new Error("disk I/O error");
    };
    await fixture.kept.closeLeftAsync(fixture.saved.list()[0]!, "host");
    assert.deepEqual([fixture.spawner.forgotten, fixture.saved.list().length], [[], 1]);
    isFailing.now = false;
    fixture.kept.tryAgain();
    await vi.waitFor(() => assert.deepEqual([fixture.spawner.forgotten, fixture.saved.list(), fixture.kept.list()], [[record.key], [], []]));
  });

  it("removes nothing of a tab that opened again after its close couldn't be saved", async () => {
    const fixture: Fixture = new Fixture();
    const shell: KeptShell = await fixture.startAsync();
    fixture.write(shell, "one");
    fixture.database.onStep = t => {
      if (t.startsWith("DELETE FROM terminals"))
        throw new Error("disk I/O error");
    };
    await fixture.kept.closeAsync("s1", shell, false, () => Promise.resolve(true));
    fixture.database.onStep = () => undefined;
    fixture.kept.reopen("s1");
    fixture.kept.tryAgain();
    assert.deepEqual([fixture.saved.list().map(t => t.sessionId), fixture.withText], [["s1"], [shell.record.id]]);
  });

  it("keeps a clear for the older shell of a tab whose window closed, until that shell's own host answers", async () => {
    const { fixture, older, newer, fail, clear } = await startTwoAsync();
    fail(true);
    clear();
    fail(false);
    await fixture.kept.closeAsync("s1", newer, false, () => Promise.resolve(true));
    assert.deepEqual([fixture.saved.list().map(t => t.sessionId), fixture.rules.content], [["s1"], ""]);

    fixture.rules.start();
    fixture.spawner.replay = "older";
    const answer = await fixture.kept.askAsync();
    const taken = await fixture.kept.attachAsync(fixture.kept.list()!.find(t => t.id === older.record.id)!, fixture.saved.list()[0]!, answer);
    assert.deepEqual([taken!.attached.replay, taken!.attached.discarded], ["", "older"]);
  });

  it("remembers that a text comes from another machine in the next shell's record too", () => {
    const fixture: Fixture = new Fixture();
    fixture.saved.save(new SavedTerminal("s1", "ssh-lab", "/work", false));
    const shell: KeptShell = fixture.kept.begin("s1", null, true)!;
    fixture.write(shell, "one");
    const next: KeptShell = fixture.kept.begin("s1", shell)!;

    assert.deepEqual([shell.record.isRemote, next.record.isRemote, fixture.kept.list()!.map(t => t.isRemote)], [true, true, [true, true]]);
  });

  it("takes a shell that no record knows without what it printed so far, keeps nothing of it, and only lets go of one that ended", async () => {
    const fixture: Fixture = new Fixture();
    fixture.spawner.replay = "printed before";
    fixture.spawner.lasting.set("stray", new FakePtyProcess(8));
    fixture.spawner.lasting.set("ended", new FakePtyProcess(9));
    const answer = await fixture.kept.askAsync();
    const terminal: SavedTerminal = new SavedTerminal("s1", "bash", "/work", false);
    const saveRow = (): boolean => {
      fixture.saved.save(terminal);
      return true;
    };
    const [stray, ended]: readonly ListedShell[] = answer.shells;
    fixture.spawner.ended.add("ended");

    await assert.rejects(fixture.kept.adoptAsync(stray!, terminal, answer, () => false), /could not be written/u);
    assert.deepEqual([fixture.saved.list(), fixture.states(), fixture.kept.isRemote("s1")], [[], [], false]);
    const taken = await fixture.kept.adoptAsync(stray!, terminal, answer, saveRow);
    assert.equal(await fixture.kept.adoptAsync(ended!, terminal, answer, saveRow), null);

    fixture.kept.open(taken!.shell, true);
    const { record, hostId, output }: KeptShell = taken!.shell;
    assert.deepEqual([taken!.attached.replay, taken!.attached.discarded, record.key, record.state, hostId, output?.marks], ["", "printed before", "stray", ShellState.Living, "host", null]);
    assert.deepEqual([fixture.released, [...fixture.spawner.lasting.keys()]], [["ended"], ["stray"]]);
  });

  it("plays back all of a shell that was taken before it printed anything", async () => {
    const fixture: Fixture = new Fixture();
    fixture.spawner.lasting.set("stray", new FakePtyProcess(8));
    const answer = await fixture.kept.askAsync();
    const terminal: SavedTerminal = new SavedTerminal("s1", "bash", "/work", false);
    fixture.saved.save(terminal);
    const taken = await fixture.kept.adoptAsync(answer.shells[0]!, terminal, answer, () => true);
    fixture.spawner.replay = "$ the first prompt";

    const again = await fixture.kept.attachAsync(taken!.shell.record, terminal, answer);

    assert.deepEqual([again!.attached.replay, again!.attached.discarded], ["$ the first prompt", ""]);
  });

  it("leaves a shell where it is while its terminal host gives no answer about it, and says so", async () => {
    const fixture: Fixture = new Fixture();
    fixture.saved.save(new SavedTerminal("s1", "bash", "/work", false));
    const shell: KeptShell = fixture.kept.begin("s1")!;
    fixture.spawner.lasting.set(fixture.kept.start(shell, "nonce")!, new FakePtyProcess(7));
    fixture.spawner.lasting.set("stray", new FakePtyProcess(8));
    fixture.spawner.listFailure = new Error("no list");
    fixture.spawner.forgetFailure = new Error("no answer");

    assert.equal(await fixture.kept.hasEndedAsync(shell), false);
    assert.equal(await fixture.kept.endUnknownAsync({ key: "stray", program: "bash", hasExited: false }, { hostId: "host", shells: [], mayOthersRun: false }), false);

    assert.deepEqual([fixture.states(), fixture.released, fixture.messages.map(t => t.includes("no list")), fixture.messages.at(-1)?.includes("no answer")], [[[ShellState.Pending, false]], [], [true, false], true]);
  });

  it("sees that a shell exited only in an answer of its own host, and lets go of one that is gone as it's attached", async () => {
    const fixture: Fixture = new Fixture();
    const { record }: KeptShell = await fixture.startAsync();
    const sure: ShellRecord = fixture.kept.list()![0]!;
    const running = await fixture.kept.askAsync();
    fixture.spawner.ended.add(record.key);
    const exited = await fixture.kept.askAsync();

    assert.deepEqual([KeptShells.hasExited(sure, null), KeptShells.hasExited(sure, running), KeptShells.hasExited(sure, { ...exited, hostId: "other" }), KeptShells.hasExited(sure, exited)], [false, false, false, true]);
    const tab = KeptShells.ofTerminal(fixture.saved.list()[0]!, [sure], exited);
    assert.deepEqual([tab.living, tab.over, tab.uncertain], [[sure], [], []]);
    assert.equal(await fixture.kept.attachAsync(sure, fixture.saved.list()[0]!, exited, true), null);
    assert.deepEqual([fixture.states(), fixture.released], [[[ShellState.Over, false]], [record.id]]);
  });

  it("shows first the shell that its tab showed last", async () => {
    const fixture: Fixture = new Fixture();
    const [first, second, third]: readonly KeptShell[] = [await fixture.startAsync(), await fixture.startAsync(), await fixture.startAsync()];
    const answer = await fixture.kept.askAsync();
    fixture.database.run("UPDATE terminals SET shown_shell = ?", first!.record.id);

    assert.deepEqual(KeptShells.ofTerminal(fixture.saved.list()[0]!, fixture.kept.list()!, answer).living.map(t => t.id), [first, third, second].map(t => t!.record.id));
  });

  it("removes the record of a start that failed, and not one whose shell runs after all or whose records can't be read", async () => {
    const fixture: Fixture = new Fixture();
    const running: KeptShell = await fixture.startAsync();
    await fixture.kept.discardAsync(running);
    assert.deepEqual(fixture.states(), [[ShellState.Living, false]]);

    const failed: KeptShell = fixture.kept.begin("s1")!;
    fixture.database.onStep = t => {
      if (t.startsWith("SELECT"))
        throw new Error("disk I/O error");
    };
    await fixture.kept.discardAsync(failed);
    assert.equal(fixture.kept.isRemote("s1"), true);
    fixture.database.onStep = () => undefined;
    assert.equal(fixture.states().length, 2);
    await fixture.kept.discardAsync(failed);

    assert.deepEqual([fixture.states(), fixture.released], [[[ShellState.Living, false]], [failed.record.id]]);
  });

  it("removes at the start of a run what has nothing left to show, and forgets a terminal that nobody closed by hand", async () => {
    const fixture: Fixture = new Fixture();
    const [shell] = await shellsAsync(fixture, "a");
    fixture.database.run("DELETE FROM terminals");
    fixture.kept.sweep();
    assert.deepEqual([fixture.states(), fixture.rules.content, fixture.released.includes(shell!.record.id)], [[], "", true]);

    const shown: KeptShell = await fixture.startAsync();
    const closed: ShellRecord | null = fixture.kept.forget("s1", true, shown.record, "host");
    assert.deepEqual([closed?.id, closed?.isClosed, fixture.saved.list()], [shown.record.id, true, []]);
    assert.equal(await fixture.kept.endLeftAsync(closed!, null), false);
    fixture.saved.save(new SavedTerminal("s2", "bash", "/work", false));
    assert.equal(fixture.kept.forget("s2"), null);
    await fixture.kept.closeLeftAsync(new SavedTerminal("s2", "bash", "/work", false), null);
  });

  it("clears a tab only when that can be written, and keeps nothing more of a shell whose text it can't name", async () => {
    const fixture: Fixture = new Fixture();
    const shell: KeptShell = await fixture.startAsync();
    fixture.write(shell, "one");
    const fail = (part: string | null): void => {
      fixture.database.onStep = t => {
        if (!Object.isNull(part) && t.startsWith(part))
          throw new Error("disk I/O error");
      };
    };
    fail("UPDATE terminals SET cleared_number");
    assert.deepEqual([fixture.kept.clear("s1", shell, "mark"), fixture.kept.clear("s1", null, ""), fixture.withText.length], [false, false, 1]);

    fail("SELECT shells.text_id, shells.marks");
    assert.equal(fixture.kept.clear("s1", shell, "mark"), true);
    fail(null);
    assert.deepEqual([shell.output?.marks, fixture.withText], [null, []]);
  });

  it("counts a program's clear also in a terminal whose shell has no record", async () => {
    const fixture: Fixture = new Fixture();
    await shellsAsync(fixture, "a");

    fixture.kept.openUnkept("s1", false)!.clear(false);

    assert.deepEqual([fixture.rules.content, fixture.states()], ["", []]);
  });

  it("lets shells live on also where no text is kept", async () => {
    const fixture: Fixture = new Fixture();
    const kept: KeptShells = new KeptShells(fixture.spawner, fixture.records, null, { write: t => void fixture.messages.push(t) }, t => fixture.released.push(t));
    const { record }: KeptShell = await fixture.startAsync();
    fixture.spawner.replay = "printed";

    const taken = await kept.attachAsync(fixture.kept.list()![0]!, fixture.saved.list()[0]!, await kept.askAsync());
    kept.open(taken!.shell);
    assert.deepEqual([taken!.attached.replay, taken!.shell.output, taken!.shell.replay, kept.openUnkept("s1", false)], ["printed", null, { start: 0, isFound: false, counted: 0 }, null]);
    assert.deepEqual(kept.readOlder("s1", KeptShells.ofTerminal(fixture.saved.list()[0]!, kept.list()!, null)), { text: null, isRemote: false, isWaiting: false });
    assert.equal(kept.clear("s1", taken!.shell, "mark"), true);
    kept.tryAgain();
    await kept.closeAsync("s1", taken!.shell, true, () => Promise.resolve(true));

    assert.deepEqual([kept.list(), fixture.released.includes(record.id), fixture.messages], [[], true, []]);
  });

  it.each([[false, 9, true], [true, 9, false]])("goes on with a playback where the last save ended, whether it lost its start: %s", async (isTruncated, start, isCounted) => {
    const fixture: Fixture = new Fixture();
    const shell: KeptShell = await fixture.startAsync();
    const mark: ClearMark = new ClearMark();
    mark.append("$ before ");
    shell.output = fixture.texts.open(shell.record)!;
    shell.output.append(`${JSON.stringify(recordOf("before"))}\n`, { piece: 0, row: 0 }, { piece: 1, row: 0 });
    shell.output.save({ isClosed: false, isRunning: false, running: null }, "", { piece: 1, row: 0 }, mark.toText());
    fixture.spawner.replay = "$ before after";
    fixture.spawner.isTruncated = isTruncated;

    const taken = await fixture.kept.attachAsync(fixture.kept.list()![0]!, fixture.saved.list()[0]!, await fixture.kept.askAsync());

    assert.deepEqual(taken!.shell.replay, { start, isFound: true, counted: isCounted ? start : 0 });
  });

  it("waits at the end for the shells whose close is saved only then", async () => {
    const fixture: Fixture = new Fixture();
    const { record }: KeptShell = await fixture.startAsync();
    fixture.database.onStep = t => {
      if (t.startsWith("DELETE FROM terminals"))
        throw new Error("disk I/O error");
    };
    await fixture.kept.closeLeftAsync(fixture.saved.list()[0]!, "host");
    fixture.database.onStep = () => undefined;

    await fixture.kept.finishAsync();

    assert.deepEqual([fixture.spawner.forgotten, fixture.saved.list(), fixture.kept.list()], [[record.key], [], []]);
  });

  it("gives the text above a new shell only to one whose older shell surely ended", async () => {
    for (const isOver of [true, false]) {
      const fixture: Fixture = new Fixture();
      const before: KeptShell = await fixture.startAsync();
      fixture.write(before, "one");
      const textId: string = before.output!.currentId;
      if (isOver)
        await fixture.kept.endAsync(before, () => Promise.resolve(true));
      const next: KeptShell = fixture.kept.begin("s1", before)!;
      fixture.kept.open(next, false, before);

      assert.deepEqual(next.output?.above, isOver ? [textId] : []);
    }
  });

  it("takes an older shell for one that may still run, and its terminal for one of another machine, while the records can't be read", async () => {
    const fixture: Fixture = new Fixture();
    const before: KeptShell = await fixture.startAsync();
    fixture.write(before, "one");
    await fixture.kept.endAsync(before, () => Promise.resolve(true));
    const next: KeptShell = fixture.kept.begin("s1", before)!;
    const known: boolean = fixture.kept.isRemote("s1");
    const list = vi.spyOn(fixture.records, "list").mockImplementation(() => {
      throw new Error("disk I/O error");
    });

    fixture.kept.open(next, false, before);

    assert.deepEqual([next.output?.above, known, fixture.kept.isRemote("s1")], [[], false, true]);
    list.mockRestore();
    const remote: KeptShell | null = fixture.kept.begin("s2", null, true);
    assert.deepEqual([remote?.record.isRemote, fixture.kept.isRemote("s2")], [true, true]);
  });

  it("gives no shell to a terminal whose record can't be written, and closes that terminal all the same", async () => {
    const fixture: Fixture = new Fixture();
    fixture.saved.save(new SavedTerminal("s1", "bash", "/work", false));
    const begin = vi.spyOn(fixture.records, "begin").mockReturnValue(null);
    assert.equal(fixture.kept.begin("s1", null), null);
    begin.mockRestore();
    const stop = vi.fn(() => Promise.resolve(true));

    await fixture.kept.closeAsync("s1", null, true, stop);

    assert.deepEqual([fixture.saved.list(), stop.mock.calls.length], [[], 1]);
  });

  it("keeps knowing a shell whose end or removal can't be written", async () => {
    const fixture: Fixture = new Fixture();
    const shell: KeptShell = await fixture.startAsync();
    vi.spyOn(fixture.records, "end").mockReturnValue(false);
    vi.spyOn(fixture.records, "remove").mockReturnValue(false);

    await fixture.kept.endAsync(shell, () => Promise.resolve(true));
    fixture.kept.remove(shell.record, "host");

    assert.deepEqual([fixture.states(), shell.livesOn, fixture.released], [[[ShellState.Living, false]], true, []]);
  });

  it("lets go of the text of every shell that closed, also of one that can't live on", async () => {
    const fixture: Fixture = new Fixture();
    for (let time: number = 0; time < 3; time++) {
      fixture.saved.save(new SavedTerminal("s1", "bash", "/work", false));
      const shell: KeptShell = fixture.kept.begin("s1", null)!;
      fixture.write(shell, "one");
      await fixture.kept.closeAsync("s1", shell, true, () => Promise.resolve(true));
    }

    assert.equal((Reflect.get(fixture.texts, "outputs") as ReadonlySet<unknown>).size, 0);
  });
});
