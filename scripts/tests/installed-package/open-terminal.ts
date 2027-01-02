/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PassThrough } from "node:stream";

import type { JsonValue } from "@noldova/context.json";
import { ShellClients } from "@noldova/desktop.protocol";
import { DataDirectory, EventChannel, type IMethodHandler, OwnershipLock, ProcessSupervisor, RequestContext, ShellDatabase, ShellMigrations, WorkTracker } from "@noldova/desktop.runtime";
import { FakeRuntimePartContext } from "@noldova/desktop.runtime/testing";
import { RuntimePart } from "@noldova/terminal/runtime";

import { InstalledPartFailedException } from "./installed-part-failed.exception.ts";
import { OpenTerminalResources } from "./open-terminal.resources.ts";

class InstalledTerminal {
  private readonly handlers: Map<string, IMethodHandler> = new Map<string, IMethodHandler>();
  private readonly echoed: PromiseWithResolvers<void> = Promise.withResolvers<void>();
  private output: string = String.empty;

  private static field(value: unknown, name: string): unknown {
    return Object.isObject(value) && !Array.isArray(value) ? Object.fromEntries(Object.entries(value))[name] : undefined;
  }

  public async runAsync(): Promise<void> {
    const require: NodeJS.Require = createRequire(import.meta.url);
    console.log(OpenTerminalResources.formatResolved(OpenTerminalResources.runtimePackage, require.resolve(OpenTerminalResources.runtimePackage)));
    console.log(OpenTerminalResources.formatResolved(OpenTerminalResources.ptyPackage, require.resolve(OpenTerminalResources.ptyPackage)));
    const folder: string = await mkdtemp(path.join(tmpdir(), OpenTerminalResources.dataPrefix));
    const lock: OwnershipLock = OwnershipLock.acquire(new DataDirectory(folder));
    try {
      const database: ShellDatabase = await ShellDatabase.openAsync(lock, ShellMigrations.all);
      try {
        const processes: ProcessSupervisor = ProcessSupervisor.create(database, process.platform, process.env, new PassThrough().resume());
        try {
          await this.openAsync(this.createContext(processes, folder));
        }
        finally {
          await processes.stopAllAsync();
        }
      }
      finally {
        await database.shellSaves.endAsync();
        database.close();
      }
    }
    finally {
      lock.release();
      await rm(folder, { recursive: true, force: true });
    }
  }

  private createContext(processes: ProcessSupervisor, folder: string): FakeRuntimePartContext {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    context.answer("moduleId", OpenTerminalResources.moduleId);
    context.answer("moduleFolder", folder);
    context.answer("getWorkFolderAsync", () => Promise.resolve(tmpdir()));
    context.answer("startProcessAsync", request => processes.startAsync(OpenTerminalResources.moduleId, request));
    context.answer("startPseudoTerminalAsync", request => processes.startPseudoTerminalAsync(OpenTerminalResources.moduleId, request));
    context.answer("registerMethod", (name, handler) => void this.handlers.set(name, handler));
    context.answer("declareEvent", name => new EventChannel(payload => this.publish(name, payload), () => undefined));
    context.answer("beginWork", description => new WorkTracker(() => undefined).begin(description));
    context.database.answer("read", () => undefined);
    context.database.answer("readAll", () => []);
    context.database.answer("run", () => ({ changes: 0, lastInsertRowid: 0 }));
    context.database.answer("transaction", action => action());
    context.settings.answer("read", () => null);
    return context;
  }

  private publish(name: string, payload: JsonValue): void {
    const data: unknown = InstalledTerminal.field(payload, OpenTerminalResources.dataField);
    if (name !== OpenTerminalResources.outputEvent || !Object.isString(data))
      return;
    this.output += data;
    const answer: number = this.output.indexOf(OpenTerminalResources.marker);
    if (answer >= 0 && this.output.includes(OpenTerminalResources.promptEndMark, answer))
      this.echoed.resolve();
  }

  private async openAsync(context: FakeRuntimePartContext): Promise<void> {
    const part: RuntimePart = new RuntimePart();
    try {
      await part.activateAsync(context);
      const listed: unknown = InstalledTerminal.field(await this.callAsync(OpenTerminalResources.shellsMethod, null), OpenTerminalResources.shellsField);
      const shells: readonly unknown[] = Array.isArray(listed) ? listed : [];
      const shell: unknown = shells.find(t => InstalledTerminal.field(t, OpenTerminalResources.defaultField) === true) ?? shells[0];
      const shellId: unknown = InstalledTerminal.field(shell, OpenTerminalResources.idField);
      if (!Object.isString(shellId))
        throw new InstalledPartFailedException(OpenTerminalResources.noShell);
      const size: JsonValue = { cols: OpenTerminalResources.columns, rows: OpenTerminalResources.rows };
      const opened: JsonValue = await this.callAsync(OpenTerminalResources.openMethod, { shellId, folder: tmpdir(), size, storedLimit: OpenTerminalResources.storedLimit });
      const sessionId: unknown = InstalledTerminal.field(opened, OpenTerminalResources.sessionField);
      if (!Object.isString(sessionId))
        throw new InstalledPartFailedException(OpenTerminalResources.noTerminal);
      const deadline: AbortSignal = AbortSignal.timeout(OpenTerminalResources.echoTimeout);
      deadline.addEventListener("abort", () => this.echoed.reject(new InstalledPartFailedException(OpenTerminalResources.formatEchoMissing(this.output))), { once: true });
      await this.callAsync(OpenTerminalResources.inputMethod, { sessionId, data: `${OpenTerminalResources.command}${OpenTerminalResources.enter}` });
      await this.echoed.promise;
      const whileOpen: number = InstalledTerminal.countKept(context);
      await this.callAsync(OpenTerminalResources.closeMethod, { sessionId });
      const afterClose: number = InstalledTerminal.countKept(context);
      if (whileOpen !== 1 || afterClose !== 0)
        throw new InstalledPartFailedException(OpenTerminalResources.formatKept(whileOpen, afterClose));
      console.log(OpenTerminalResources.formatOpened(shellId));
    }
    finally {
      await part.deactivateAsync();
    }
    InstalledTerminal.checkAfterwards(context);
  }

  private static countKept(context: FakeRuntimePartContext): number {
    const database: DatabaseSync = new DatabaseSync(path.join(context.moduleFolder, OpenTerminalResources.databaseFile), { readOnly: true });
    try {
      return database.prepare(OpenTerminalResources.keptQuery).all().length;
    }
    finally {
      database.close();
    }
  }

  private static checkAfterwards(context: FakeRuntimePartContext): void {
    const logged: readonly string[] = context.log.callsOf("write").map(t => String(t[0]));
    if (logged.length > 0)
      throw new InstalledPartFailedException(OpenTerminalResources.formatLogged(logged));
    const tools: readonly string[] = context.tools.callsOf("register").map(t => String(InstalledTerminal.field(t[0], OpenTerminalResources.nameField)));
    const active: number = context.tools.activeCallsOf("register").length;
    if (tools.length === 0 || active > 0)
      throw new InstalledPartFailedException(OpenTerminalResources.formatTools(tools, active));
  }

  private async callAsync(name: string, payload: JsonValue): Promise<JsonValue> {
    const handler: IMethodHandler | undefined = this.handlers.get(name);
    if (Object.isUndefined(handler))
      throw new InstalledPartFailedException(OpenTerminalResources.formatMethodMissing(name));
    const signal: AbortSignal = AbortSignal.timeout(OpenTerminalResources.requestTimeout);
    return handler.handleAsync(new RequestContext(ShellClients.mainProcess, payload, signal, OpenTerminalResources.connection, OpenTerminalResources.window));
  }
}

await new InstalledTerminal().runAsync();
