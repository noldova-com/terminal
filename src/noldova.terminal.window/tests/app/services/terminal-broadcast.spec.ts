/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { computed, signal, type Signal, type WritableSignal } from "@angular/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EnteredInput } from "../../../src/app/models/entered-input.ts";
import { TerminalTabKey } from "../../../src/app/models/terminal-tab-key.ts";
import { TerminalBroadcast, type BroadcastState } from "../../../src/app/services/terminal-broadcast.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

const NOTHING: EnteredInput = { line: null, held: null };
const HELD: EnteredInput = { line: null, held: "Tab" };
const HELD_NOTE: string = "Not shared: Tab was used";
const WARNING: string = "Don't type a secret that shows: each line goes to all at Enter";
/** What is said while nothing is kept back: on Windows the warning, right after the sharing is turned on. */
const QUIET: string | null = navigator.platform.startsWith("Win") ? WARNING : null;
const missedNote = (count: number): string => count === 1 ? "Not shared with 1 terminal" : `Not shared with ${count} terminals`;
const lineOf = (text: string, end: string = "\r"): EnteredInput => ({ line: { text, end, receivers: 0 }, held: null });

describe("TerminalBroadcast", () => {
  const typed: Map<string, string[]> = new Map<string, string[]>();
  const states: Map<string, string> = new Map<string, string>();
  const remote: Set<string> = new Set<string>();
  /** The terminals that take no line now. */
  const refusing: Set<string> = new Set<string>();
  /** The number that each terminal's line began with, as the runtime keeps it. */
  const begun: Map<string, number> = new Map<string, number>();
  let broadcast: TerminalBroadcast = new TerminalBroadcast();

  const readAsync = async (sessionIds: readonly string[]): Promise<readonly BroadcastState[]> =>
    sessionIds.map(t => ({ state: states.get(t) ?? "Open", isRemote: remote.has(t) }));

  const own = (sessionId: string, text: string): void => void typed.set(`${sessionId} own`, [...typed.get(`${sessionId} own`) ?? [], text]);

  /** Types into a terminal, for which the runtime then gives `answer`: a whole line at its Enter, or a line kept back. */
  const type = (sessionId: string, data: string, answer: EnteredInput | Promise<EnteredInput> = lineOf(data.slice(0, -1), data.slice(-1))): void =>
    broadcast.enter(sessionId, () => own(sessionId, data), async t => {
      own(sessionId, data);
      const named: number = begun.get(sessionId) ?? t;
      if (/[\r\u0003]$/u.test(data))
        begun.delete(sessionId);
      else
        begun.set(sessionId, named);
      const { line, held } = await answer;
      return { line: Object.isNull(line) ? null : { ...line, receivers: named }, held };
    });

  const note = (): string | null => broadcast.note()?.text ?? null;

  /** What went to the terminals, once all that has its answer has gone out. */
  const sentAsync = async (): Promise<Readonly<Record<string, readonly string[]>>> => {
    // Every answer here is a settled promise, so all of it is done before the next task.
    await new Promise<void>(resolve => {
      const channel: MessageChannel = new MessageChannel();
      channel.port1.onmessage = () => resolve();
      channel.port2.postMessage(null);
    });
    return Object.fromEntries([...typed].filter(([name]) => !name.endsWith(" own")));
  };

  const join = (sessionId: string, name: string = sessionId): void => {
    broadcast.join(sessionId, { enterLineAsync: (text, end) => {
      if (refusing.has(sessionId))
        return Promise.resolve(false);
      typed.set(name, [...typed.get(name) ?? [], text + end]);
      return Promise.resolve(true);
    } });
  };

  const tab = (instance: string, sessionId: string | null, group: Signal<string | null>): () => void =>
    broadcast.addTab("terminal.session", instance, { broadcastSessionId: () => sessionId, broadcastGroup: () => group() });

  beforeEach(() => {
    broadcast = new TerminalBroadcast();
    broadcast.connect(readAsync);
    typed.clear();
    states.clear();
    remote.clear();
    refusing.clear();
    begun.clear();
  });

  it("sends what a picked terminal types to every other picked terminal, once each, and nothing from or to one not picked", async () => {
    join("broadcast-1");
    join("broadcast-2");
    join("broadcast-2", "broadcast-2 again");
    join("broadcast-3");
    broadcast.toggle("broadcast-1");
    broadcast.toggle("broadcast-2");

    type("broadcast-1", "ls\r");
    type("broadcast-2", "\u0003");
    type("broadcast-3", "pwd\r");

    expect(await sentAsync()).toEqual({ "broadcast-1": ["\u0003"], "broadcast-2": ["ls\r"] });
    expect([...broadcast.picked()]).toEqual(["broadcast-1", "broadcast-2"]);
  });

  it("picks every terminal under All terminals, stops them all, and picks one terminal from its tab on and off", () => {
    join("broadcast-1");
    join("broadcast-2");

    const canPickAll: boolean = broadcast.canPickAll;
    broadcast.pickAll();
    broadcast.pickAll();
    const all: string[] = [...broadcast.picked()];
    broadcast.stop();
    broadcast.toggle("broadcast-2");
    const one: string[] = [...broadcast.picked()];
    const isOn: boolean = broadcast.isOn;
    broadcast.toggle("broadcast-2");

    expect([canPickAll, all, one, isOn, broadcast.isOn]).toEqual([true, ["broadcast-1", "broadcast-2"], ["broadcast-2"], true, false]);
  });

  it("picks no terminal that no pane shows, and stops a broadcast once its last pane but one leaves", () => {
    join("broadcast-1");
    const leave: () => void = broadcast.join("broadcast-2", { enterLineAsync: () => Promise.resolve(true) });
    const second: () => void = broadcast.join("broadcast-2", { enterLineAsync: () => Promise.resolve(true) });
    broadcast.toggle("broadcast-9");
    broadcast.pickAll();

    leave();
    const afterOne: boolean = broadcast.isPicked("broadcast-2");
    second();

    expect([broadcast.isPicked("broadcast-9"), afterOne, broadcast.isPicked("broadcast-2"), [...broadcast.picked()], broadcast.isOn,
      broadcast.canPickAll]).toEqual([false, true, false, [], false, false]);
  });

  it("finds the terminal a tab shows, and none for a tab it doesn't know or no tab", () => {
    const remove: () => void = broadcast.addTab("terminal.session", "broadcast-1", { broadcastSessionId: () => "broadcast-1", broadcastGroup: () => null });
    const replaced: () => void = broadcast.addTab("terminal.panel", null, { broadcastSessionId: () => "p1", broadcastGroup: () => null });
    const panel: () => void = broadcast.addTab("terminal.panel", null, { broadcastSessionId: () => "p2", broadcastGroup: () => null });
    replaced();

    const found: (string | null)[] = [
      broadcast.sessionOf(TerminalTabKey.fromArguments({ tab: "view/terminal.session/broadcast-1" })),
      broadcast.sessionOf(TerminalTabKey.fromArguments({ tab: "view/terminal.panel" })),
      broadcast.sessionOf(TerminalTabKey.fromArguments({ tab: "view/terminal.session/broadcast-2" })),
      broadcast.sessionOf(null)
    ];
    remove();
    panel();

    expect([...found, broadcast.sessionOf(TerminalTabKey.fromArguments({ tab: "view/terminal.session/broadcast-1" }))]).toEqual(["broadcast-1", "p2", null, null, null]);
  });

  it("keeps each group's broadcast to its own group, takes no group with fewer than two terminals, and stopping one group leaves the other running", async () => {
    for (const id of ["broadcast-1", "broadcast-2", "broadcast-3", "broadcast-4", "broadcast-5", "broadcast-6"])
      join(id);
    tab("one", "broadcast-1", signal("group-a"));
    tab("two", "broadcast-2", signal("group-a"));
    tab("three", "broadcast-3", signal("group-b"));
    tab("four", "broadcast-4", signal("group-b"));
    tab("five", "broadcast-5", signal(null));
    tab("six", "broadcast-6", signal("group-c"));
    broadcast.toggleGroup("group-a");
    broadcast.toggleGroup("group-b");
    broadcast.toggleGroup("group-c");

    type("broadcast-1", "ls\r");
    type("broadcast-3", "pwd\r");
    type("broadcast-5", "id\r");
    type("broadcast-6", "w\r");
    type("broadcast-9", "x\r");
    const counts: number[] = ["group-a", "group-b", "group-c", "group-d", TerminalBroadcast.everyGroup].map(t => broadcast.countIn(t));
    const sent: unknown = await sentAsync();
    broadcast.toggleGroup("group-a");

    expect(sent).toEqual({ "broadcast-2": ["ls\r"], "broadcast-4": ["pwd\r"] });
    expect([counts, [...broadcast.picked()], broadcast.isGroupOn("group-a"), broadcast.isGroupOn("group-b"), broadcast.isGroupOn("group-c")])
      .toEqual([[2, 2, 1, 0, 6], ["broadcast-3", "broadcast-4"], false, true, false]);
  });

  it("follows a tab dragged into or out of a broadcasting group at once, and stops the group once it holds fewer than two terminals", () => {
    join("broadcast-1");
    join("broadcast-2");
    join("broadcast-3");
    const second: WritableSignal<string | null> = signal("group-a");
    const third: WritableSignal<string | null> = signal("group-b");
    tab("one", "broadcast-1", signal("group-a"));
    tab("two", "broadcast-2", second);
    tab("three", "broadcast-3", third);
    const count: Signal<number> = computed(() => broadcast.countIn("group-a"));
    broadcast.toggleGroup("group-a");

    third.set("group-a");
    const joined: [string[], number] = [[...broadcast.picked()], count()];
    third.set("group-b");
    second.set("group-b");
    broadcast.prune();

    expect([joined, count(), [...broadcast.picked()], broadcast.isOn]).toEqual([[["broadcast-1", "broadcast-2", "broadcast-3"], 3], 1, [], false]);
  });

  it("updates whether it's on, which terminals it picks and whether there are enough to pick at once, for whatever reads them", () => {
    const isOn: Signal<boolean> = computed(() => broadcast.isOn);
    const canPickAll: Signal<boolean> = computed(() => broadcast.canPickAll);
    const picked: Signal<boolean> = computed(() => broadcast.isPicked("broadcast-2"));
    join("broadcast-1");
    const before: boolean[] = [isOn(), canPickAll(), picked()];

    const leave: () => void = broadcast.join("broadcast-2", { enterLineAsync: () => Promise.resolve(true) });
    const enough: boolean = canPickAll();
    broadcast.pickAll();
    const on: boolean[] = [isOn(), picked()];
    leave();

    expect([before, enough, on, isOn(), canPickAll()]).toEqual([[false, false, false], true, [true, true], false, false]);
  });

  it("keeps the terminals picked from their tabs while two are left, or while none has left, and drops a lone one left behind", () => {
    join("broadcast-1");
    const leaveTwo: () => void = broadcast.join("broadcast-2", { enterLineAsync: () => Promise.resolve(true) });
    const leave: () => void = broadcast.join("broadcast-3", { enterLineAsync: () => Promise.resolve(true) });
    const remove: () => void = tab("one", "broadcast-1", signal(null));
    broadcast.toggle("broadcast-1");
    remove();
    const lone: string[] = [...broadcast.picked()];
    broadcast.toggle("broadcast-2");
    broadcast.toggle("broadcast-3");
    leave();
    const two: string[] = [...broadcast.picked()];
    leaveTwo();

    expect([lone, two, [...broadcast.picked()]]).toEqual([["broadcast-1"], ["broadcast-1", "broadcast-2"], []]);
  });

  it("tells each listener of every change to the picks, and no longer one that stopped listening", () => {
    join("broadcast-1");
    join("broadcast-2");
    let heard: number = 0;
    const stop: () => void = broadcast.onChange(() => heard++);

    broadcast.pickAll();
    broadcast.stop();
    broadcast.stop();
    broadcast.toggle("broadcast-1");
    const before: number = heard;
    stop();
    broadcast.toggle("broadcast-1");

    // On Windows the warning comes and goes with the first of them, and its listeners hear that too.
    const count: number = Object.isNull(QUIET) ? 3 : 5;
    expect([before, heard, broadcast.isOn]).toEqual([count, count, false]);
  });

  it("types into its own terminal at once, and gives the others whole lines only, in the order they were entered", async () => {
    join("broadcast-1");
    join("broadcast-2");
    broadcast.pickAll();
    let answer: (entered: EnteredInput) => void = () => undefined;

    type("broadcast-1", "l", NOTHING);
    type("broadcast-1", "\r", new Promise<EnteredInput>(resolve => answer = resolve));
    type("broadcast-1", "pwd\r");
    const before: readonly unknown[] = [typed.get("broadcast-1 own"), await sentAsync()];
    answer(lineOf("l"));

    expect(before).toEqual([["l", "\r", "pwd\r"], {}]);
    expect(await sentAsync()).toEqual({ "broadcast-2": ["l\r", "pwd\r"] });
  });

  it("says why a line is kept back once a key of it was, until a key of the next line isn't, and tells whoever listens", async () => {
    join("broadcast-1");
    join("broadcast-2");
    broadcast.pickAll();
    const heard: boolean[] = [];
    broadcast.onChange(() => heard.push(broadcast.isHeld));

    type("broadcast-1", "l", NOTHING);
    await sentAsync();
    const before: string | null = note();
    type("broadcast-1", "\t", HELD);
    type("broadcast-1", "\r", HELD);
    const sent: unknown = await sentAsync();
    const held: string | null = note();
    type("broadcast-1", "l", NOTHING);
    await sentAsync();

    expect([before, sent, held, note(), heard]).toEqual([QUIET, {}, HELD_NOTE, QUIET, [true, false]]);
  });

  it.each([["Secret", "Not shared: this may be a password"], ["Key", "Not shared: a special key was used"], ["Unseen", "Not shared: the line isn't shown"],
    ["Begun", "Not shared: the line began before"], ["SigningIn", "Not shared: signing in"], ["NotConnected", "Not shared: not connected"], ["Unknown", "Not shared: this can't be checked"],
    ["Later", "Not shared: this can't be checked"]])("names the reason in a few words: %s", async (held, text) => {
    join("broadcast-1");
    join("broadcast-2");
    broadcast.pickAll();

    type("broadcast-1", "a", { line: null, held });
    await sentAsync();

    expect(note()).toBe(text);
  });

  it.each(["Hidden", "SigningIn", "NotConnected", "Unknown"])("says nothing of a state that no key met: %s", async state => {
    join("broadcast-1");
    join("broadcast-2");
    broadcast.pickAll();
    const notes: (string | null)[] = [];
    broadcast.onChange(() => notes.push(note()));

    states.set("broadcast-2", state);
    broadcast.look();
    type("broadcast-1", "ls\r");
    await sentAsync();
    broadcast.look();
    await sentAsync();

    expect([notes.filter(t => t?.startsWith("Not shared") === true), broadcast.isHeld]).toEqual([[], false]);
  });

  it("says how many terminals didn't take a line, until they take one", async () => {
    for (const sessionId of ["broadcast-1", "broadcast-2", "broadcast-3"])
      join(sessionId);
    refusing.add("broadcast-2");
    broadcast.pickAll();

    type("broadcast-1", "ls\r");
    await sentAsync();
    const one: string | null = note();
    refusing.add("broadcast-3");
    type("broadcast-1", "id\r");
    await sentAsync();
    const two: string | null = note();
    refusing.clear();
    type("broadcast-1", "pwd\r");

    expect([one, two]).toEqual([missedNote(1), missedNote(2)]);
    expect([await sentAsync(), broadcast.isHeld]).toEqual([{ "broadcast-3": ["ls\r", "pwd\r"], "broadcast-2": ["pwd\r"] }, false]);
  });

  it("takes the note away once the person types in a terminal that isn't picked", async () => {
    for (const sessionId of ["broadcast-1", "broadcast-2", "broadcast-3"])
      join(sessionId);
    broadcast.toggle("broadcast-1");
    broadcast.toggle("broadcast-2");
    type("broadcast-1", "\t", HELD);
    await sentAsync();

    type("broadcast-3", "l");

    expect(broadcast.isHeld).toBe(false);
  });

  // After the change comes only the Enter, or first a key or a paste.
  it.each<readonly [name: string, then: readonly string[]]>([["Enter", []], ["Tab", ["\t"]], ["an arrow", ["\u001b[A"]], ["a paste", [" -l"]], ["a letter", ["a"]]])(
    "gives a line only to those picked at its first key and since then, when the picks change before %s", async (_name, then) => {
      for (const sessionId of ["broadcast-1", "broadcast-2", "broadcast-3", "broadcast-4"])
        join(sessionId);
      for (const sessionId of ["broadcast-1", "broadcast-2", "broadcast-3"])
        broadcast.toggle(sessionId);

      type("broadcast-1", "ls", NOTHING);
      broadcast.toggle("broadcast-4");
      broadcast.toggle("broadcast-3");
      broadcast.toggle("broadcast-3");
      for (const data of then)
        type("broadcast-1", data, NOTHING);
      type("broadcast-1", "\r", lineOf("ls"));
      const sent: unknown = await sentAsync();
      const missed: string | null = note();
      type("broadcast-1", "pwd\r");

      expect([sent, missed]).toEqual([{ "broadcast-2": ["ls\r"] }, missedNote(2)]);
      expect(await sentAsync()).toEqual({ "broadcast-2": ["ls\r", "pwd\r"], "broadcast-3": ["pwd\r"], "broadcast-4": ["pwd\r"] });
    });

  it.each([[7, ["ls\r"]], [8, undefined]])("keeps a line's receivers over %i changes of the picks while it's typed", async (changes, reached) => {
    for (const sessionId of ["broadcast-1", "broadcast-2", "broadcast-3"])
      join(sessionId);
    broadcast.toggle("broadcast-1");
    broadcast.toggle("broadcast-2");
    type("broadcast-1", "l", NOTHING);

    for (let change: number = 0; change < changes; change++) {
      broadcast.toggle("broadcast-3");
      type("broadcast-1", "s", NOTHING);
      broadcast.toggle("broadcast-3");
    }
    type("broadcast-1", "\r", lineOf("ls"));

    expect((await sentAsync())["broadcast-2"]).toEqual(reached);
  });

  it("gives a line to nobody when the sharing was turned off and on in the middle of it, or after its Enter while its answer waits", async () => {
    join("broadcast-1");
    join("broadcast-2");
    broadcast.pickAll();
    type("broadcast-1", "ls", NOTHING);
    broadcast.stop();
    broadcast.pickAll();
    type("broadcast-1", "\r", lineOf("ls"));
    await sentAsync();
    let answer: (entered: EnteredInput) => void = () => undefined;
    type("broadcast-1", "id\r", new Promise<EnteredInput>(resolve => answer = resolve));
    broadcast.stop();
    broadcast.pickAll();
    answer(lineOf("id"));

    expect([await sentAsync(), note()]).toEqual([{}, missedNote(1)]);
    broadcast.stop();
    expect(broadcast.isHeld).toBe(false);
  });

  it("gives a line neither to a tab dragged into the group in the middle of it nor to a terminal opened then", async () => {
    for (const sessionId of ["broadcast-1", "broadcast-2", "broadcast-3"])
      join(sessionId);
    const third: WritableSignal<string | null> = signal("group-b");
    tab("one", "broadcast-1", signal("group-a"));
    tab("two", "broadcast-2", signal("group-a"));
    tab("three", "broadcast-3", third);
    broadcast.toggleGroup("group-a");

    type("broadcast-1", "ls", NOTHING);
    third.set("group-a");
    join("broadcast-4");
    tab("four", "broadcast-4", signal("group-a"));
    type("broadcast-1", "\r", lineOf("ls"));

    expect(await sentAsync()).toEqual({ "broadcast-2": ["ls\r"] });
  });

  it("gives each terminal less time to enter a line than it waits for the answer", async () => {
    join("broadcast-1");
    const times: number[] = [];
    broadcast.join("broadcast-2", { enterLineAsync: (_text, _end, until) => Promise.resolve(times.push(until) > 0) });
    broadcast.pickAll();
    const before: number = Date.now();

    type("broadcast-1", "ls\r");
    await sentAsync();

    expect(times.map(t => t >= before + 2_000 && t <= Date.now() + 2_000)).toEqual([true]);
  });

  it("says that no answer came, not that nothing was shared, when a terminal takes too long to answer, and names those that refused beside it", async () => {
    join("broadcast-1");
    const answers: Promise<boolean>[] = [new Promise<boolean>(() => undefined), Promise.resolve(true)];
    broadcast.join("broadcast-2", { enterLineAsync: () => answers[0]! });
    broadcast.join("broadcast-3", { enterLineAsync: () => answers[1]! });
    broadcast.pickAll();
    await sentAsync();
    const notes: (string | null)[] = [];
    vi.useFakeTimers();
    try {
      for (const other of [true, false]) {
        answers[1] = Promise.resolve(other);
        type("broadcast-1", "ls\r");
        await vi.advanceTimersByTimeAsync(3_000);
        notes.push(note());
      }
    }
    finally {
      vi.useRealTimers();
    }

    expect(notes).toEqual(["No answer from 1 terminal", "Not shared with 1, no answer from 1 terminal"]);
  });

  it("goes on with the others when one can't be reached, and says that no answer came", async () => {
    join("broadcast-1");
    broadcast.join("broadcast-2", { enterLineAsync: () => Promise.reject(new Error("The runtime is gone.")) });
    join("broadcast-3");
    broadcast.pickAll();
    const reported: ReturnType<typeof vi.spyOn> = vi.spyOn(globalThis, "reportError").mockImplementation(() => undefined);

    type("broadcast-1", "ls\r");

    expect([await sentAsync(), reported.mock.calls.length, note()]).toEqual([{ "broadcast-3": ["ls\r"] }, 1, "No answer from 1 terminal"]);
    reported.mockRestore();
  });

  it("shares nothing when the terminal can't be asked, and goes on with the next line", async () => {
    join("broadcast-1");
    join("broadcast-2");
    broadcast.pickAll();
    const reported: ReturnType<typeof vi.spyOn> = vi.spyOn(globalThis, "reportError").mockImplementation(() => undefined);

    type("broadcast-1", "l\r", Promise.reject(new Error("The runtime is gone.")));
    type("broadcast-1", "pwd\r");

    expect([await sentAsync(), reported.mock.calls.length]).toEqual([{ "broadcast-2": ["pwd\r"] }, 1]);
    reported.mockRestore();
  });

  it("shares nothing when no answer comes in time", async () => {
    join("broadcast-1");
    join("broadcast-2");
    broadcast.pickAll();
    await sentAsync();
    vi.useFakeTimers();
    try {
      type("broadcast-1", "l", new Promise<EnteredInput>(() => undefined));
      await vi.advanceTimersByTimeAsync(3_000);

      expect([[...typed.keys()], note()]).toEqual([["broadcast-1 own"], "Not shared: this can't be checked"]);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("says once, each time it's turned on, that lines go to all of them and a shown secret with them, when one shows another computer", async () => {
    join("broadcast-1");
    join("broadcast-2");
    broadcast.pickAll();
    await sentAsync();
    const local: string | null = note();
    remote.add("broadcast-2");
    broadcast.look();
    await vi.waitFor(() => expect(note()).not.toBeNull(), { timeout: SpecWait.milliseconds });
    const first: string | null = note();
    broadcast.stop();
    const stopped: string | null = note();
    broadcast.pickAll();

    await vi.waitFor(() => expect(note()).toBe(first), { timeout: SpecWait.milliseconds });
    // On Windows it's told at once, since no password prompt can be told for sure there.
    expect([local, first, stopped]).toEqual([QUIET, WARNING, null]);
  });
});
