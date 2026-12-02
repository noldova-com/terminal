/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { afterEach, describe, expect, it } from "vitest";

import { ToggleProvidedException } from "../../../src/app/exceptions/toggle-provided.exception.ts";
import { TerminalToggle } from "../../../src/app/services/terminal-toggle.ts";
import { TerminalPartContext } from "../../fixtures/terminal-part-context.fixture.ts";

describe("TerminalToggle", () => {
  const unregisters: (() => void)[] = [];

  afterEach(() => {
    for (const unregister of unregisters.splice(0))
      unregister();
  });

  it("leaves the toggle to the Terminals panel until an app provides one", async () => {
    expect(await TerminalToggle.runAsync()).toBe(false);
  });

  it("runs the provider at each toggle and gives what it answers, waiting for an answer that comes later", async () => {
    const context: TerminalPartContext = new TerminalPartContext();
    const answers: (boolean | Promise<boolean>)[] = [true, Promise.resolve(false), Promise.resolve(true)];
    let runs: number = 0;
    unregisters.push(TerminalToggle.provide(context, () => answers[runs++] ?? false));

    const toggled: boolean[] = [await TerminalToggle.runAsync(), await TerminalToggle.runAsync(), await TerminalToggle.runAsync()];

    expect([toggled, runs, context.logs]).toEqual([[true, false, true], 3, []]);
  });

  it("leaves the toggle to the Terminals panel when the provider throws or its answer fails, and says so in the providing app's log", async () => {
    const context: TerminalPartContext = new TerminalPartContext();
    let fails: boolean = true;
    unregisters.push(TerminalToggle.provide(context, () => {
      if (fails)
        throw new Error("The line isn't shown.");
      return Promise.reject(new Error("The part stopped."));
    }));

    const first: boolean = await TerminalToggle.runAsync();
    fails = false;
    const second: boolean = await TerminalToggle.runAsync();

    expect([first, second]).toEqual([false, false]);
    expect(context.logs).toEqual([
      "Toggle Terminal showed the Terminals panel instead of the app's terminal: Error: The line isn't shown.",
      "Toggle Terminal showed the Terminals panel instead of the app's terminal: Error: The part stopped."
    ]);
  });

  it("refuses a second provider until the first is removed, and a removed provider's remover leaves a later one in place", async () => {
    const context: TerminalPartContext = new TerminalPartContext();
    const removeFirst: () => void = TerminalToggle.provide(context, () => true);

    expect(() => TerminalToggle.provide(context, () => true)).toThrow(ToggleProvidedException);
    removeFirst();
    unregisters.push(TerminalToggle.provide(context, () => true));
    removeFirst();

    expect(await TerminalToggle.runAsync()).toBe(true);
  });
});
