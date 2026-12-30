/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import { JsonException, type JsonValue } from "@noldova/context.json";
import type { EventChannel, IRuntimePartContext, RequestContext } from "@noldova/desktop.runtime";

import { RequestClient } from "../models/request-client.ts";
import type { TerminalHost } from "../services/terminal-host.ts";
import { LocalModel } from "./local-model.ts";
import { PromptAi, type AiPlace, type AiQuestion } from "./prompt-ai.ts";

/** Serves the model on this Mac to the windows: its download, and the questions at a prompt. Until the first question nothing of it runs. */
export class LocalAi {
  private static readonly folder: string = "local-ai";
  private static readonly tellMilliseconds: number = 250;
  private readonly context: IRuntimePartContext;
  private readonly host: TerminalHost;
  private readonly changed: EventChannel;
  private known: LocalModel | null = null;
  private getting: AbortController | null = null;
  private got: number | null = null;
  private failure: string | null = null;

  public constructor(context: IRuntimePartContext, host: TerminalHost) {
    this.context = context;
    this.host = host;
    this.changed = context.declareEvent("terminal.aiChanged");
    context.registerMethod("terminal.aiState", { handleAsync: () => this.stateAsync() });
    context.registerMethod("terminal.aiGet", { handleAsync: async () => this.get() });
    context.registerMethod("terminal.aiStopGetting", { handleAsync: async () => this.stopGetting() });
    context.registerMethod("terminal.aiRemove", { handleAsync: () => this.removeAsync() });
    context.registerMethod("terminal.aiAsk", { handleAsync: t => this.askAsync(t) });
  }

  public dispose(): void {
    this.getting?.abort();
    this.known?.dispose();
  }

  private model(): LocalModel {
    this.known ??= new LocalModel(path.join(this.context.moduleFolder, LocalAi.folder));
    return this.known;
  }

  private async stateAsync(): Promise<JsonValue> {
    return { canRun: LocalModel.canRun(), bytes: LocalModel.bytes, isThere: await this.model().isThereAsync(), got: this.got, failure: this.failure };
  }

  private async tellAsync(): Promise<void> {
    this.changed.publish(await this.stateAsync());
  }

  /** The download goes on when its window closes, so it doesn't belong to the request that started it. */
  private get(): null {
    if (Object.isNull(this.getting) && LocalModel.canRun())
      void this.getAsync();
    return null;
  }

  private async getAsync(): Promise<void> {
    const getting: AbortController = new AbortController();
    this.getting = getting;
    this.got = 0;
    this.failure = null;
    let toldAt: number = 0;
    await this.tellAsync();
    try {
      await this.model().getAsync(bytes => {
        this.got = bytes;
        if (Date.now() - toldAt < LocalAi.tellMilliseconds)
          return;
        toldAt = Date.now();
        void this.tellAsync();
      }, getting.signal);
    }
    catch (error) {
      if (!getting.signal.aborted)
        this.failure = error instanceof Error ? error.message : String(error);
    }
    this.getting = null;
    this.got = null;
    await this.tellAsync();
  }

  private stopGetting(): null {
    this.getting?.abort();
    return null;
  }

  private async removeAsync(): Promise<null> {
    if (Object.isNull(this.getting))
      await this.model().removeAsync();
    await this.tellAsync();
    return null;
  }

  private async askAsync(context: RequestContext): Promise<JsonValue> {
    const { sessionId, question } = LocalAi.read(context.payload);
    const place: AiPlace = this.host.placeOf(sessionId, RequestClient.fromContext(context));
    return { ...await PromptAi.askAsync(this.model(), question, place, context.signal) };
  }

  private static read(payload: JsonValue): { readonly sessionId: string; readonly question: AiQuestion } {
    if (Object.isPlainObject(payload)) {
      const { sessionId, words, command, exitCode, output } = payload as Readonly<Record<string, unknown>>;
      if (Object.isString(sessionId) && Object.isString(words))
        return { sessionId, question: { words } };
      if (Object.isString(sessionId) && Object.isString(command) && Object.isNumber(exitCode) && Object.isString(output))
        return { sessionId, question: { command, exitCode, output } };
    }
    throw new JsonException("A question has words, or a command with its exit code and output.", "$");
  }
}
