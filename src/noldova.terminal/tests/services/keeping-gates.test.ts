/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { beforeEach, describe, it } from "vitest";

import { type KeepingState, KeepingGates } from "../../src/services/keeping-gates.ts";
import { FakeKeepingSettings } from "../fixtures/fake-keeping-settings.fixture.ts";

const OUTPUT: string = "terminal.keepOutput";
const SSH: string = "terminal.keepSshOutput";

describe("KeepingGates", () => {
  let settings: FakeKeepingSettings;
  let logged: string[];
  let gates: KeepingGates;

  beforeEach(() => {
    settings = new FakeKeepingSettings();
    for (const name of ["terminal.restoreTerminals", OUTPUT, SSH])
      settings.values.set(name, true);
    logged = [];
    gates = new KeepingGates(settings, t => logged.push(t));
  });

  const stateOf = ({ isWanted, isSavedWanted, isWaiting }: KeepingState): readonly boolean[] => [isWanted, isSavedWanted, isWaiting];

  it("has a name for settings that were never changed too, and that isn't the one of a state that can't be read", () => {
    const unchanged: KeepingState = gates.read(false);
    settings.savedFailure = new Error("no answer");
    const unreadable: KeepingState = gates.read(false);
    gates.read(true);

    assert.deepEqual([stateOf(unchanged), unchanged.marks, stateOf(unreadable), unreadable.marks, logged.length], [[true, true, false], "[null,null]", [false, false, true], null, 1]);
  });

  it("names other settings for the text of other machines alone, whose setting changes nothing for this computer's", () => {
    const before: readonly KeepingState[] = [gates.read(false), gates.read(true)];
    settings.change(SSH, false);
    settings.change(SSH, true);
    const after: readonly KeepingState[] = [gates.read(false), gates.read(true)];

    assert.equal(after[0]!.marks, before[0]!.marks);
    assert.notEqual(after[1]!.marks, before[1]!.marks);

    settings.change(OUTPUT, false);
    assert.deepEqual([gates.read(false), gates.read(true)].map(stateOf), [[false, false, false], [false, false, false]]);
  });

  it("keeps text only while it's wanted by what is saved and by what waits", () => {
    const { marks }: KeepingState = gates.read(false);
    settings.holdsSaves = true;
    settings.change(OUTPUT, false);
    assert.deepEqual([stateOf(gates.read(false)), gates.read(false).marks], [[false, true, true], marks]);

    settings.change(OUTPUT, true);
    settings.endSave();
    assert.deepEqual(stateOf(gates.read(false)), [false, false, true]);

    settings.endSave();
    assert.deepEqual(stateOf(gates.read(false)), [true, true, false]);
    assert.notEqual(gates.read(false).marks, marks);
  });

  it("says that it's off while the setting in memory is, also while it waits or what is saved can't be read, and by what is saved once nothing waits", () => {
    const isOff = (): boolean => gates.read(false).isOff;
    settings.holdsSaves = true;
    settings.change(OUTPUT, false);
    const states: boolean[] = [isOff()];
    settings.endSave("Lost");
    states.push(isOff());
    settings.change(OUTPUT, true);
    states.push(isOff());
    settings.savedFailure = new Error("no answer");
    states.push(isOff());
    settings.change(OUTPUT, false);
    states.push(isOff());

    assert.deepEqual(states, [true, true, false, false, true]);
  });

  it("goes by what is saved once nothing waits, also when the setting in memory is another one", () => {
    settings.holdsSaves = true;
    settings.change(OUTPUT, false);
    settings.endSave("Lost");

    assert.deepEqual([settings.values.get(OUTPUT), stateOf(gates.read(false))], [true, [false, false, false]]);
  });

  it("waits until no change waits any more, and stops waiting when the app ends", async () => {
    await gates.settledAsync();
    settings.holdsSaves = true;
    settings.change(OUTPUT, false);
    settings.change(SSH, false);
    let isSettled: boolean = false;
    const settled: Promise<void> = gates.settledAsync().then(() => void (isSettled = true));
    settings.endSave();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(isSettled, false);
    settings.endSave("Failed");
    await settled;

    settings.change(OUTPUT, true);
    const cut: Promise<void> = gates.settledAsync();
    gates.stop();
    await assert.rejects(cut, /the app ends/u);
    // Somebody who comes to it only now doesn't wait either.
    await assert.rejects(gates.settledAsync(), /the app ends/u);
    settings.endSave();
    await gates.settledAsync();
  });
});
