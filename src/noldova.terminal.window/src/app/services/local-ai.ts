/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { signal, type Signal, type WritableSignal } from "@angular/core";
import type { JsonValue } from "@noldova/context.json";
import type { IWindowPartContext } from "@noldova/desktop.window";

/** Whether this computer can run the model, its size, whether it's here, how much of a download came, and why the last one failed. */
export type LocalAiState = { readonly canRun: boolean; readonly bytes: number; readonly isThere: boolean; readonly got: number | null; readonly failure: string | null };

/** A command to write at the prompt, or an empty one, with what it does, what is risky about it, and why the last one failed. */
export type LocalAiAnswer = { readonly command: string; readonly does: string; readonly why: string; readonly marks: readonly string[] };

export type LocalAiQuestion = { readonly words: string } | { readonly command: string; readonly exitCode: number; readonly output: string };

/** The model on this Mac, as this window sees it. */
export class LocalAi {
  private static readonly known: WritableSignal<LocalAiState | null> = signal<LocalAiState | null>(null);
  private static context: IWindowPartContext | null = null;
  /** Null until the first answer of the runtime. */
  public static readonly state: Signal<LocalAiState | null> = LocalAi.known.asReadonly();

  public static serve(context: IWindowPartContext): void {
    LocalAi.context = context;
    context.onEvent("terminal.aiChanged", t => LocalAi.known.set(t as unknown as LocalAiState));
    context.requestAsync("terminal.aiState", null).then(t => LocalAi.known.set(t as unknown as LocalAiState), (error: unknown) => context.log(`The state of the local AI couldn't be read: ${error}`));
  }

  public static async askAsync(sessionId: string, question: LocalAiQuestion, signal: AbortSignal): Promise<LocalAiAnswer> {
    return await LocalAi.requestAsync("terminal.aiAsk", { sessionId, ...question }, signal) as unknown as LocalAiAnswer;
  }

  public static async getAsync(): Promise<void> {
    await LocalAi.requestAsync("terminal.aiGet", null);
  }

  public static async stopGettingAsync(): Promise<void> {
    await LocalAi.requestAsync("terminal.aiStopGetting", null);
  }

  public static async removeAsync(): Promise<void> {
    await LocalAi.requestAsync("terminal.aiRemove", null);
  }

  public static openSettings(): void {
    void LocalAi.context?.runCommandAsync("desktop.openSettings", { page: "terminal.localAi" });
  }

  private static async requestAsync(method: string, parameters: JsonValue, signal?: AbortSignal): Promise<JsonValue> {
    if (Object.isNull(LocalAi.context))
      throw new Error("The terminal isn't active in this window.");
    return await LocalAi.context.requestAsync(method, parameters, signal);
  }
}
