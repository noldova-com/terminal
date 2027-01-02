/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalSize } from "@noldova/terminal.protocol";

import type { IPtyProcess } from "../../src/interfaces/i-pty-process.ts";
import type { IPtySpawner } from "../../src/interfaces/i-pty-spawner.ts";
import { AttachedPty } from "../../src/models/attached-pty.ts";
import type { ListedShells } from "../../src/models/listed-shells.ts";
import { FakePtyProcess } from "./fake-pty-process.fixture.ts";

export class FakePtySpawner implements IPtySpawner {
  public readonly spawned: FakePtyProcess[] = [];
  public readonly calls: string[] = [];
  public readonly environments: Readonly<Record<string, string>>[] = [];
  public readonly inheritsCursor: boolean[] = [];
  public failure: Error | string | null = null;
  public hold: Promise<void> | null = null;
  public readonly held: PromiseWithResolvers<void> = Promise.withResolvers<void>();
  public holding: number = 0;
  public isEndable: boolean = true;
  public readonly lastingKeys: (string | null)[] = [];
  public readonly lasting: Map<string, FakePtyProcess> = new Map<string, FakePtyProcess>();
  public readonly attached: string[] = [];
  public readonly forgotten: string[] = [];
  public attachFailure: Error | null = null;
  public listFailure: Error | null = null;
  public forgetFailure: Error | null = null;
  public replay: string = String.empty;
  /** What single shells printed, by their keys; `replay` is that of every other. */
  public readonly replays: Map<string, string> = new Map<string, string>();
  /** The program of every lasting shell. */
  public program: string = "/bin/bash";
  public mayOthersRun: boolean = false;
  /** Each terminal host that starts has an id of its own. */
  public hostId: string | null = "host";
  /** What the lists below call a shell, such as the terminal it is in. */
  public nameOf: (key: string) => string = t => t;
  /** The lasting shells that ended and are still listed. */
  public readonly ended: Set<string> = new Set<string>();
  public isTruncated: boolean = false;
  public keptSize: TerminalSize | null = null;
  public isEndForced: boolean = false;
  public early: string | null = null;
  public onWrite: ((data: string) => void) | null = null;
  private readonly waiting: PromiseWithResolvers<FakePtyProcess>[] = [];

  public nextSpawnAsync(): Promise<FakePtyProcess> {
    const next: PromiseWithResolvers<FakePtyProcess> = Promise.withResolvers<FakePtyProcess>();
    this.waiting.push(next);
    return next.promise;
  }

  public async spawnAsync(
    file: string,
    args: readonly string[] | string,
    folder: string,
    columns: number,
    rows: number,
    environment: Readonly<Record<string, string>>,
    inheritCursor: boolean,
    lastingKey: string | null = null): Promise<IPtyProcess> {
    if (!Object.isNull(this.failure))
      throw this.failure;
    if (!Object.isNull(this.hold)) {
      this.holding++;
      this.held.resolve();
      await this.hold;
    }
    if (!Object.isNull(lastingKey) && this.lasting.has(lastingKey))
      throw new Error(`the key ${lastingKey} is taken`);
    const process: FakePtyProcess = new FakePtyProcess(1_000 + this.spawned.length);
    process.isEndable = this.isEndable;
    process.isEndForced = this.isEndForced;
    process.isLasting = !Object.isNull(lastingKey);
    process.early = this.early;
    process.onWrite = this.onWrite;
    this.calls.push(`${file} [${Object.isString(args) ? args : args.join(" ")}] in ${folder} at ${columns}x${rows}`);
    this.environments.push(environment);
    this.inheritsCursor.push(inheritCursor);
    this.lastingKeys.push(Object.isNull(lastingKey) ? null : this.nameOf(lastingKey));
    if (!Object.isNull(lastingKey))
      this.keep(lastingKey, process);
    this.spawned.push(process);
    for (const next of this.waiting.splice(0))
      next.resolve(process);
    return process;
  }

  /** The terminal host has the shell from now on, until it's let go. */
  public keep(key: string, process: FakePtyProcess): void {
    this.lasting.set(key, process);
    process.onExit(t => {
      // Without a code and a signal only the connection is gone.
      if ((!Object.isUndefined(t.exitCode) || !Object.isUndefined(t.signal)) && this.lasting.get(key) === process)
        this.ended.add(key);
    });
    process.onEnded = () => this.drop(key, process);
  }

  public async attachAsync(key: string, hostId: string, toDiscarded: (replay: string, isTruncated: boolean) => number = () => 0, onlyRunning: boolean = false): Promise<AttachedPty | null> {
    await Promise.resolve();
    if (!Object.isNull(this.attachFailure))
      throw this.attachFailure;
    this.ensureHost(hostId);
    const process: FakePtyProcess | undefined = this.lasting.get(key);
    if (Object.isUndefined(process) || onlyRunning && this.ended.has(key))
      return null;
    process.isLasting = true;
    this.attached.push(this.nameOf(key));
    const replay: string = this.replays.get(key) ?? this.replay;
    const discarded: number = toDiscarded(replay, this.isTruncated);
    const played: string = replay.slice(discarded);
    if (played !== "")
      void process.waitUntilReadAsync().then(() => process.emitData(played));
    return new AttachedPty(process, this.isTruncated, played.length, this.keptSize, played, replay.slice(0, discarded));
  }

  public async listLastingAsync(): Promise<ListedShells> {
    await Promise.resolve();
    if (!Object.isNull(this.listFailure))
      throw this.listFailure;
    return { hostId: this.hostId, shells: [...this.lasting].map(([key]) => ({ key, program: this.program, hasExited: this.ended.has(key) })), mayOthersRun: this.mayOthersRun };
  }

  public async forgetAsync(key: string, hostId: string | null, onlyEnded: boolean = false): Promise<boolean> {
    await Promise.resolve();
    this.ensureHost(hostId);
    if (onlyEnded && !this.ended.has(key))
      return !this.lasting.has(key);
    this.forgotten.push(this.nameOf(key));
    if (!Object.isNull(this.forgetFailure))
      throw this.forgetFailure;
    this.drop(key);
    return true;
  }

  private ensureHost(hostId: string | null): void {
    if (!Object.isNull(hostId) && hostId !== this.hostId)
      throw new Error("another terminal host answers");
  }

  /** As the terminal host does: a shell that ended stays listed until it's let go. */
  private drop(key: string, process: FakePtyProcess | undefined = this.lasting.get(key)): void {
    if (this.lasting.get(key) !== process)
      return;
    this.lasting.delete(key);
    this.ended.delete(key);
  }
}
