/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { EndedBy, TerminalCommandEnded, TerminalCommandStart, TerminalCommandStarted, TerminalNames, TerminalReference, TerminalScreen, type TerminalCwd,
  type TerminalExited } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import { TerminalNotActiveException } from "../../../src/app/exceptions/terminal-not-active.exception.ts";
import { TerminalListener } from "../../../src/app/services/terminal-listener.ts";
import { TerminalListeners } from "../../../src/app/services/terminal-listeners.ts";
import { TerminalPart } from "../../../src/app/services/terminal-part.ts";
import { Resources } from "../../../src/resources.ts";
import { FakeRuntime } from "../../fixtures/fake-runtime.fixture.ts";

class HeardEvents {
  public readonly heard: string[] = [];

  public onCommandStarted(started: TerminalCommandStarted): void {
    this.heard.push(`started ${started.command}`);
  }

  public onOutputStarted(start: TerminalCommandStart): void {
    this.heard.push(`output ${start.offset} ${start.command}`);
  }

  public onOutputPrinted(reference: TerminalReference): void {
    this.heard.push(`printed ${reference.sessionId}`);
  }

  public onCommandEnded(ended: TerminalCommandEnded): void {
    this.heard.push(`ended ${ended.exitCode}`);
  }

  public onPromptStarted(reference: TerminalReference): void {
    this.heard.push(`prompt ${reference.sessionId}`);
  }

  public onCwdChanged(cwd: TerminalCwd): void {
    this.heard.push(`cwd ${cwd.cwd}`);
  }

  public onScreenChanged(screen: TerminalScreen): void {
    this.heard.push(`screen ${screen.isAlternate}`);
  }

  public onExited(exited: TerminalExited): void {
    this.heard.push(`exited ${exited.exit.exitCode}`);
  }
}

describe("TerminalListener", () => {
  let runtime: FakeRuntime;
  let stopServing: () => void;

  beforeEach(() => {
    runtime = new FakeRuntime();
    stopServing = TerminalPart.serve(runtime.context);
  });

  afterEach(() => {
    stopServing();
  });

  it("tells a listener each event of its own terminal, in order, and none of another terminal's", () => {
    const events: HeardEvents = new HeardEvents();
    const stop: () => void = TerminalListener.listen("s1", events);

    runtime.context.emit(TerminalNames.promptStartedEvent, new TerminalReference("s1").toJson());
    runtime.context.emit(TerminalNames.commandStartedEvent, new TerminalCommandStarted("s1", "vim notes").toJson());
    runtime.context.emit(TerminalNames.commandStartedEvent, new TerminalCommandStarted("s2", "ls").toJson());
    runtime.context.emit(TerminalNames.outputStartedEvent, new TerminalCommandStart("s1", 12, 1_767_225_600_000, "vim notes").toJson());
    runtime.context.emit(TerminalNames.screenChangedEvent, new TerminalScreen("s1", true).toJson());
    runtime.context.emit(TerminalNames.outputPrintedEvent, new TerminalReference("s1").toJson());
    runtime.context.emit(TerminalNames.screenChangedEvent, new TerminalScreen("s1", false).toJson());
    runtime.context.emit(TerminalNames.commandEndedEvent, new TerminalCommandEnded("s1", 0).toJson());
    runtime.context.emit(TerminalNames.commandEndedEvent, new TerminalCommandEnded("s2", 1).toJson());
    runtime.changeCwd("s1", "/work/src");
    runtime.exitSession("s1", 3, EndedBy.Exit);
    stop();

    expect(events.heard)
      .toEqual(["prompt s1", "started vim notes", "output 12 vim notes", "screen true", "printed s1", "screen false", "ended 0", "cwd /work/src", "exited 3"]);
  });

  it("tells a listener when a command first prints, whether at once, after a delay or in the alternate screen, and nothing for a silent command", () => {
    const events: HeardEvents = new HeardEvents();
    const stop: () => void = TerminalListener.listen("s1", events);
    const run = (command: string, steps: readonly (() => void)[]): void => {
      runtime.context.emit(TerminalNames.outputStartedEvent, new TerminalCommandStart("s1", 0, 1_767_225_600_000, command).toJson());
      for (const step of steps)
        step();
      runtime.context.emit(TerminalNames.commandEndedEvent, new TerminalCommandEnded("s1", 0).toJson());
    };
    const printed = (): void => runtime.context.emit(TerminalNames.outputPrintedEvent, new TerminalReference("s1").toJson());

    run("true", []);
    run("sleep 1; echo done", [() => events.heard.push("a second later"), printed]);
    run("top", [() => runtime.context.emit(TerminalNames.screenChangedEvent, new TerminalScreen("s1", true).toJson()), printed]);
    stop();

    expect(events.heard).toEqual(["output 0 true", "ended 0", "output 0 sleep 1; echo done", "a second later", "printed s1", "ended 0",
      "output 0 top", "screen true", "printed s1", "ended 0"]);
  });

  it("tells a listener none of another terminal's events, and skips each event a listener doesn't have", () => {
    const events: HeardEvents = new HeardEvents();
    const stops: (() => void)[] = [TerminalListener.listen("s1", events), TerminalListener.listen("s2", {})];

    const sessionId: string = "s2";
    runtime.context.emit(TerminalNames.commandStartedEvent, new TerminalCommandStarted(sessionId, "ls").toJson());
    runtime.context.emit(TerminalNames.outputStartedEvent, new TerminalCommandStart(sessionId, 4, 1_767_225_600_000, "ls").toJson());
    runtime.context.emit(TerminalNames.outputPrintedEvent, new TerminalReference(sessionId).toJson());
    runtime.context.emit(TerminalNames.commandEndedEvent, new TerminalCommandEnded(sessionId, 0).toJson());
    runtime.context.emit(TerminalNames.promptStartedEvent, new TerminalReference(sessionId).toJson());
    runtime.context.emit(TerminalNames.screenChangedEvent, new TerminalScreen(sessionId, true).toJson());
    runtime.changeCwd(sessionId, "/work");
    runtime.exitSession(sessionId, 0, EndedBy.Exit);
    for (const stop of stops)
      stop();

    expect(events.heard).toEqual([]);
  });

  it("calls only the events a listener has, and nothing once disposed, letting go of every event", () => {
    const ends: (number | null)[] = [];
    const before: number = runtime.context.listenerCount(TerminalNames.commandEndedEvent);
    const stop: () => void = TerminalListener.listen("s1", { onCommandEnded: t => void ends.push(t.exitCode) });

    runtime.context.emit(TerminalNames.commandStartedEvent, new TerminalCommandStarted("s1", "ls").toJson());
    runtime.context.emit(TerminalNames.commandEndedEvent, new TerminalCommandEnded("s1", null).toJson());
    stop();
    stop();
    runtime.context.emit(TerminalNames.commandEndedEvent, new TerminalCommandEnded("s1", 2).toJson());

    expect(ends).toEqual([null]);
    expect([TerminalNames.commandStartedEvent, TerminalNames.outputStartedEvent, TerminalNames.outputPrintedEvent, TerminalNames.commandEndedEvent,
      TerminalNames.promptStartedEvent, TerminalNames.cwdChangedEvent, TerminalNames.screenChangedEvent, TerminalNames.exitedEvent]
      .map(t => runtime.context.listenerCount(t)))
      .toEqual([0, 0, 0, before, 0, 0, 0, 0]);
  });

  it("logs an event it can't read, naming it, and goes on with the next", () => {
    const events: HeardEvents = new HeardEvents();
    const stop: () => void = TerminalListener.listen("s1", events);

    runtime.context.emit(TerminalNames.screenChangedEvent, { sessionId: "s1" });
    runtime.context.emit(TerminalNames.screenChangedEvent, new TerminalScreen("s1", true).toJson());
    stop();

    expect(events.heard).toEqual(["screen true"]);
    expect(runtime.context.logs.some(t => t.includes(TerminalNames.screenChangedEvent))).toBe(true);
  });

  it("passes on a failure to read an event that isn't the payload's, and logs none", () => {
    const failure: Error = new Error("The reader broke.");
    const screen: MockInstance<typeof TerminalScreen.fromJson> = vi.spyOn(TerminalScreen, "fromJson").mockImplementation(() => {
      throw failure;
    });
    const stop: () => void = TerminalListener.listen("s1", new HeardEvents());
    try {
      expect(() => runtime.context.emit(TerminalNames.screenChangedEvent, {})).toThrow(failure);
    }
    finally {
      screen.mockRestore();
      stop();
    }

    expect(runtime.context.logs).toEqual([]);
  });

  it("tells each listener still listening that it was detached, once, and then tells it nothing and lets go of every event", () => {
    const events: HeardEvents = new HeardEvents();
    const detached: string[] = [];
    const before: number = runtime.context.listenerCount(TerminalNames.commandEndedEvent);
    TerminalListener.listen("s1", { onDetached: () => void detached.push("first") });
    const stopped: () => void = TerminalListener.listen("s1", { onDetached: () => void detached.push("stopped") });
    const stop: () => void = TerminalListener.listen("s1", { onCommandEnded: t => events.onCommandEnded(t), onDetached: () => void detached.push("second") });
    TerminalListener.listen("s2", {});
    stopped();

    TerminalListeners.detachAll();
    TerminalListeners.detachAll();
    stop();
    runtime.context.emit(TerminalNames.commandEndedEvent, new TerminalCommandEnded("s1", 0).toJson());

    expect([detached, events.heard]).toEqual([["first", "second"], []]);
    expect([TerminalNames.commandStartedEvent, TerminalNames.commandEndedEvent, TerminalNames.exitedEvent].map(t => runtime.context.listenerCount(t)))
      .toEqual([0, before, 0]);
  });

  it("logs a listener that throws when it is detached, and still tells every other listener", () => {
    const told: string[] = [];
    const failure: Error = new Error("The listener broke.");
    TerminalListener.listen("s1", { onDetached: () => void told.push("first") });
    TerminalListener.listen("s1", {
      onDetached: () => {
        throw failure;
      }
    });
    TerminalListener.listen("s2", { onDetached: () => void told.push("third") });

    TerminalListeners.detachAll();

    expect([told, runtime.context.logs.filter(t => t.includes("detached"))]).toEqual([["first", "third"], [Resources.formatDetachedFailed(failure)]]);
  });

  it("refuses to listen while Terminal isn't active in the window", () => {
    stopServing();
    stopServing = () => undefined;

    expect(() => TerminalListener.listen("s1", {})).toThrow(TerminalNotActiveException);
  });
});
