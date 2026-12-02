/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { afterEach, describe, expect, it } from "vitest";

import { NewTerminalProvidedException } from "../../../src/app/exceptions/new-terminal-provided.exception.ts";
import { TerminalNew } from "../../../src/app/services/terminal-new.ts";
import { TerminalPartContext } from "../../fixtures/terminal-part-context.fixture.ts";

describe("TerminalNew", () => {
  const unregisters: (() => void)[] = [];

  afterEach(() => {
    for (const unregister of unregisters.splice(0))
      unregister();
  });

  it("leaves New Terminal to the Terminals panel until an app provides it", async () => {
    expect([TerminalNew.isProvided, await TerminalNew.runAsync()]).toEqual([false, false]);
  });

  it("calls the provider at each New Terminal, waiting for an open that finishes later", async () => {
    const context: TerminalPartContext = new TerminalPartContext();
    const opened: string[] = [];
    let runs: number = 0;
    unregisters.push(TerminalNew.provide(context, () => {
      runs++;
      if (runs === 1) {
        opened.push("now");
        return;
      }
      return Promise.resolve().then(() => void opened.push("later"));
    }));

    const answers: boolean[] = [await TerminalNew.runAsync(), await TerminalNew.runAsync()];

    expect([TerminalNew.isProvided, answers, opened, context.logs]).toEqual([true, [true, true], ["now", "later"], []]);
  });

  it("opens nothing else when the provider throws or its open fails, and says so in the providing app's log", async () => {
    const context: TerminalPartContext = new TerminalPartContext();
    let fails: boolean = true;
    unregisters.push(TerminalNew.provide(context, () => {
      if (fails)
        throw new Error("The chat is closed.");
      return Promise.reject(new Error("The part stopped."));
    }));

    const first: boolean = await TerminalNew.runAsync();
    fails = false;
    const second: boolean = await TerminalNew.runAsync();

    expect([first, second]).toEqual([true, true]);
    expect(context.logs).toEqual([
      "New Terminal opened no terminal: the app's terminal failed: Error: The chat is closed.",
      "New Terminal opened no terminal: the app's terminal failed: Error: The part stopped."
    ]);
  });

  it("refuses a second provider until the first is removed, and a removed provider's remover leaves a later one in place", async () => {
    const context: TerminalPartContext = new TerminalPartContext();
    const removeFirst: () => void = TerminalNew.provide(context, () => undefined);
    unregisters.push(removeFirst);

    expect(() => TerminalNew.provide(context, () => undefined)).toThrow(NewTerminalProvidedException);
    removeFirst();
    expect(TerminalNew.isProvided).toBe(false);
    let calls: number = 0;
    unregisters.push(TerminalNew.provide(context, () => void calls++));
    removeFirst();

    expect([TerminalNew.isProvided, await TerminalNew.runAsync(), calls]).toEqual([true, true, 1]);
  });
});
