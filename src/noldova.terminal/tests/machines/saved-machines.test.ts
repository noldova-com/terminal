/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { JsonException, type JsonValue } from "@noldova/context.json";
import { RequestContext } from "@noldova/desktop.runtime";
import { afterEach, beforeEach, describe, it } from "vitest";

import { type SavedMachine, SavedMachines } from "../../src/machines/saved-machines.ts";
import { FakeRuntimePartContext } from "../fixtures/fake-runtime-part-context.fixture.ts";

const ANNA: { readonly [name: string]: JsonValue } = { id: null, name: "Shop", address: "shop.example.com", port: 2222, userName: "anna" };

describe("SavedMachines", () => {
  let context: FakeRuntimePartContext;
  let machines: SavedMachines;
  let secrets: Map<string, string>;
  let failing: string | null;

  beforeEach(() => {
    context = new FakeRuntimePartContext();
    secrets = new Map<string, string>();
    failing = null;
    const act = async <T>(operation: string, name: string, action: () => T): Promise<T> => {
      if (!Object.isNull(failing) && `${operation} ${name}`.startsWith(failing))
        throw new Error("The store is locked.");
      return action();
    };
    context.secrets.answer("readAsync", name => act("read", name, () => secrets.get(name) ?? null));
    context.secrets.answer("saveAsync", (name, value) => act("save", name, () => void secrets.set(name, value)));
    context.secrets.answer("removeAsync", name => act("remove", name, () => void secrets.delete(name)));
    machines = new SavedMachines(context);
  });

  afterEach(() => context.database[Symbol.dispose]());

  async function callAsync(method: string, payload: JsonValue): Promise<JsonValue> {
    return await context.methods.get(`terminal.${method}`)!.handleAsync(new RequestContext("test", payload, new AbortController().signal, 1));
  }

  async function saveAsync(changes: { readonly [name: string]: JsonValue } = {}): Promise<string> {
    return String((await callAsync("machineSave", { ...ANNA, ...changes }) as { readonly [name: string]: JsonValue })["id"]);
  }

  function messages(): readonly string[] {
    return context.log.callsOf("write").map(t => String(t[0]));
  }

  it("keeps whether each list is open, at first the shells and not the machines", async () => {
    const sectionsAsync = async (): Promise<JsonValue | undefined> => (await callAsync("machineList", null) as { readonly [name: string]: JsonValue })["sections"];
    const first: JsonValue | undefined = await sectionsAsync();

    await callAsync("machineSection", { name: "machines", isOpen: true });
    await callAsync("machineSection", { name: "shells", isOpen: true });
    await callAsync("machineSection", { name: "shells", isOpen: false });

    assert.deepEqual([first, await sectionsAsync()], [{ shells: true, machines: false }, { shells: false, machines: true }]);
    await assert.rejects(callAsync("machineSection", { name: "others", isOpen: true }), JsonException);
  });

  it("keeps the user name in the store alone, and gives it nowhere with the list", async () => {
    const id: string = await saveAsync();

    const listed: JsonValue = await callAsync("machineList", {});
    const rows: string = JSON.stringify(context.database.readAll("SELECT * FROM machines"));

    assert.deepEqual(listed, { machines: [{ id, name: "Shop", address: "shop.example.com", port: 2222 }], sections: { shells: true, machines: false } });
    assert.deepEqual([...secrets.values()], ["anna"]);
    for (const text of [rows, JSON.stringify(listed), messages().join("\n")])
      assert.equal(text.includes("anna"), false);
  });

  it("gives ssh the port, the user and the address as arguments of their own", async () => {
    const whole: string = await saveAsync();
    const bare: string = await saveAsync({ port: null, userName: null });

    assert.deepEqual(await machines.argumentsAsync(`machine-${whole}`), ["-p", "2222", "-l", "anna", "--", "shop.example.com"]);
    assert.deepEqual(await machines.argumentsAsync(`machine-${bare}`), ["--", "shop.example.com"]);
    await assert.rejects(machines.argumentsAsync("machine-0123456789abcdef"), /isn't saved any more/);
  });

  it("keeps only a machine's own fields of a request", async () => {
    await saveAsync({ note: "made up" });

    assert.deepEqual([machines.list().length, [...secrets.values()]], [1, ["anna"]]);
  });

  it("removes the user name with the machine", async () => {
    const id: string = await saveAsync();

    await callAsync("machineRemove", { id });

    assert.deepEqual([machines.list(), secrets.size], [[], 0]);
  });

  it("keeps the machine in the list when its user name can't be removed, so it can be removed again", async () => {
    const id: string = await saveAsync();
    failing = "remove terminal.machineUser";

    await assert.rejects(callAsync("machineRemove", { id }), /The store is locked/);
    const kept: readonly SavedMachine[] = machines.list();
    failing = null;
    await callAsync("machineRemove", { id });

    assert.deepEqual([kept.map(t => t.id), machines.list(), secrets.size], [[id], [], 0]);
  });

  it("says that the user name couldn't be read, and names no secret in the log", async () => {
    const id: string = await saveAsync();
    failing = "read";

    await assert.rejects(machines.argumentsAsync(`machine-${id}`), /The user name for Shop couldn't be read/);

    assert.equal(messages().some(t => t.includes("couldn't be read")), true);
    assert.equal(messages().some(t => t.includes("anna")), false);
  });

  it.each([
    { name: "" }, { name: "  " }, { name: "a\u001b[31mb" }, { name: "n".repeat(201) }, { address: "" }, { address: "-oProxyCommand=evil" }, { address: "a b" }, { address: "anna@shop" }, { address: "shop;ls" },
    { port: 0 }, { port: 65_536 }, { port: 22.5 }, { port: "22" }, { userName: "-oProxyCommand=evil" }, { userName: "" }, { userName: "an\nna" },
    { id: "../x" }
  ])("refuses what ssh or the store could take for something else, and saves nothing: %j", async change => {
    await assert.rejects(saveAsync(change), JsonException);

    assert.deepEqual([machines.list(), secrets.size], [[], 0]);
  });

  it("tells when the machines changed", async () => {
    let changes: number = 0;
    machines.onChanged(() => changes++);

    const id: string = await saveAsync();
    await callAsync("machineRemove", { id });

    assert.equal(changes, 2);
  });
});
