/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomBytes } from "node:crypto";

import { JsonException, type JsonValue } from "@noldova/context.json";
import type { IRuntimePartContext } from "@noldova/desktop.runtime";

import { FailureText } from "../services/failure-text.ts";

/** A machine the person saved, without its user name, which is in the secret store alone. */
export type SavedMachine = { readonly id: string; readonly name: string; readonly address: string; readonly port: number | null };

/** The machines the person saved: names, addresses and ports in the database, user names in this machine's secret store. */
export class SavedMachines {
  public static readonly shellIdPrefix: string = "machine-";
  private static readonly addressPattern: RegExp = /^[\p{L}\p{N}_.:%[\]][\p{L}\p{N}_.:%[\]-]*$/u;
  private static readonly userPattern: RegExp = /^[^\s\p{Cc}-][^\p{Cc}]*$/u;
  private static readonly blankPattern: RegExp = /^\s*$|\p{Cc}/u;
  private static readonly maximumLength: number = 200;
  /** The panel's lists, and whether each is open before the person opened or closed it. */
  private static readonly sections: { readonly [name: string]: boolean } = { shells: true, machines: false };
  private static readonly maximumPort: number = 65_535;
  private readonly context: IRuntimePartContext;
  private changed: () => void = () => undefined;

  public constructor(context: IRuntimePartContext) {
    this.context = context;
    context.registerMethod("terminal.machineList", { handleAsync: async () => ({ machines: this.list(), sections: this.listSections() }) });
    context.registerMethod("terminal.machineUser", { handleAsync: async t => ({ userName: await this.readUserAsync(SavedMachines.readId(t.payload)) }) });
    context.registerMethod("terminal.machineSave", { handleAsync: t => this.saveAsync(t.payload) });
    context.registerMethod("terminal.machineRemove", { handleAsync: t => this.removeAsync(SavedMachines.readId(t.payload)) });
    context.registerMethod("terminal.machineSection", { handleAsync: async t => this.openSection(t.payload) });
  }

  public onChanged(listener: () => void): void {
    this.changed = listener;
  }

  /** The arguments ssh starts with; the user name is read only now, since the keychain may let it wait. */
  public async argumentsAsync(shellId: string): Promise<readonly string[]> {
    const id: string = shellId.slice(SavedMachines.shellIdPrefix.length);
    const machine: SavedMachine | undefined = this.list().find(t => t.id === id);
    if (Object.isUndefined(machine))
      throw new Error("The machine isn't saved any more.");
    let userName: string | null;
    try {
      userName = await this.readUserAsync(id);
    }
    catch (error: unknown) {
      this.context.log.write(`The user name of a saved machine couldn't be read: ${FailureText.read(error)}`);
      throw new Error(`The user name for ${machine.name} couldn't be read from this computer's store.`, { cause: error });
    }
    return [...Object.isNull(machine.port) ? [] : ["-p", String(machine.port)], ...Object.isNull(userName) ? [] : ["-l", userName], "--", machine.address];
  }

  public list(): readonly SavedMachine[] {
    return this.context.database.readAll("SELECT id, name, address, port FROM machines ORDER BY position")
      .map(t => ({ id: String(t["id"]), name: String(t["name"]), address: String(t["address"]), port: Object.isNull(t["port"]) ? null : Number(t["port"]) }));
  }

  private listSections(): { readonly [name: string]: boolean } {
    const chosen: readonly (readonly [string, boolean])[] = this.context.database.readAll("SELECT name, is_open FROM machine_sections").map(t => [String(t["name"]), Number(t["is_open"]) === 1]);
    return { ...SavedMachines.sections, ...Object.fromEntries(chosen) };
  }

  private openSection(payload: JsonValue): null {
    const { name, isOpen } = Object(payload) as Readonly<Record<string, unknown>>;
    if (!Object.isString(name) || !Object.hasOwn(SavedMachines.sections, name))
      throw new JsonException("The panel has no such list.", "$.name");
    this.context.database.run("INSERT INTO machine_sections (name, is_open) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET is_open = excluded.is_open", name, isOpen === true ? 1 : 0);
    return null;
  }

  private async readUserAsync(id: string): Promise<string | null> {
    const [row] = this.context.database.readAll("SELECT has_user FROM machines WHERE id = ?", id);
    if (Object.isUndefined(row) || Number(row["has_user"]) !== 1)
      return null;
    const userName: string | null = await this.context.secrets.readAsync(SavedMachines.userSecretOf(id));
    if (Object.isNull(userName))
      throw new Error("The user name is missing from this computer's store.");
    return userName;
  }

  private async saveAsync(payload: JsonValue): Promise<JsonValue> {
    const { id, name, port, userName } = Object(payload) as Readonly<Record<string, unknown>>;
    if (!SavedMachines.isText(name) || SavedMachines.blankPattern.test(name))
      throw new JsonException("The machine needs a name.", "$.name");
    const address: string = SavedMachines.readAddress(payload);
    if (!Object.isNull(port) && (!Number.isInteger(port) || Number(port) < 1 || Number(port) > SavedMachines.maximumPort))
      throw new JsonException("The port must be a number from 1 to 65535.", "$.port");
    if (!Object.isNull(userName) && (!SavedMachines.isText(userName) || !SavedMachines.userPattern.test(userName)))
      throw new JsonException("The user name isn't valid.", "$.userName");
    const key: string = Object.isNull(id) ? randomBytes(8).toString("hex") : SavedMachines.readId(payload);
    if (!Object.isNull(id) && !this.list().some(t => t.id === key))
      throw new Error("The machine isn't saved any more.");
    const user: string | null = Object.isString(userName) ? userName : null;
    if (!Object.isNull(user))
      await this.context.secrets.saveAsync(SavedMachines.userSecretOf(key), user);
    this.context.database.run("INSERT INTO machines (id, name, address, port, has_user, position) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM machines)) " +
      "ON CONFLICT (id) DO UPDATE SET name = excluded.name, address = excluded.address, port = excluded.port, has_user = excluded.has_user",
    key, name, address, Object.isNull(port) ? null : Number(port), Object.isNull(user) ? 0 : 1);
    if (Object.isNull(user) && !Object.isNull(id))
      await this.context.secrets.removeAsync(SavedMachines.userSecretOf(key));
    this.changed();
    return { id: key };
  }

  /** The secret goes first: a machine that is still listed can be removed again, a secret without a machine never. */
  private async removeAsync(id: string): Promise<null> {
    const [row] = this.context.database.readAll("SELECT has_user FROM machines WHERE id = ?", id);
    if (!Object.isUndefined(row) && Number(row["has_user"]) === 1)
      await this.context.secrets.removeAsync(SavedMachines.userSecretOf(id));
    this.context.database.run("DELETE FROM machines WHERE id = ?", id);
    this.changed();
    return null;
  }

  public static readAddress(payload: JsonValue): string {
    const address: unknown = (Object(payload) as Readonly<Record<string, unknown>>)["address"];
    if (!SavedMachines.isText(address) || !SavedMachines.addressPattern.test(address))
      throw new JsonException("The address must be a name or a number, with no spaces.", "$.address");
    return address;
  }

  private static userSecretOf(id: string): string {
    return `terminal.machineUser${id}`;
  }

  private static readId(payload: JsonValue): string {
    const id: unknown = (Object(payload) as Readonly<Record<string, unknown>>)["id"];
    if (!Object.isString(id) || !/^[0-9a-f]{16}$/u.test(id))
      throw new JsonException("The request must name a saved machine.", "$.id");
    return id;
  }

  private static isText(value: unknown): value is string {
    return Object.isString(value) && value.length > 0 && value.length <= SavedMachines.maximumLength;
  }
}
