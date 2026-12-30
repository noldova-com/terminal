/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Component, computed, type Signal } from "@angular/core";
import { ButtonComponent, ButtonVariant } from "@noldova/ui.components.angular";

import { LocalAi, type LocalAiState } from "../../services/local-ai.ts";

/** The settings page of the model that answers at the prompt: who answers, its download, and what it sees. */
@Component({
  selector: "nol-terminal-local-ai",
  templateUrl: "./local-ai.component.html",
  styleUrl: "./local-ai.component.css",
  imports: [ButtonComponent]
})
export class LocalAiComponent {
  protected readonly secondary: ButtonVariant = ButtonVariant.Secondary;
  protected readonly state: Signal<LocalAiState | null> = LocalAi.state;
  protected readonly progress: Signal<string> = computed(() => {
    const state: LocalAiState | null = this.state();
    return Object.isNull(state) ? "" : `${LocalAiComponent.megabytes(state.got ?? 0)} of ${LocalAiComponent.megabytes(state.bytes)} MB`;
  });
  protected readonly size: Signal<string> = computed(() => `${((this.state()?.bytes ?? 0) / 1e9).toFixed(1)} GB`);

  protected get(): void {
    void LocalAi.getAsync();
  }

  protected stopGetting(): void {
    void LocalAi.stopGettingAsync();
  }

  protected remove(): void {
    void LocalAi.removeAsync();
  }

  private static megabytes(bytes: number): string {
    return Math.round(bytes / 1e6).toLocaleString("en-US");
  }
}
