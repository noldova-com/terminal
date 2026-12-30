/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Component, computed, DestroyRef, effect, ElementRef, ErrorHandler, inject, signal, untracked, type Signal, type WritableSignal } from "@angular/core";
import { ClipboardWriter, ContextMenuTriggerDirective, MenuComponent, MenuItemComponent, SectionHeaderComponent, TooltipDirective } from "@noldova/ui.components.angular";

import { Resources } from "../../../resources.ts";
import { CommandList, type ListedCommand } from "../../services/command-list.ts";

/** `isOnTop` is where the row stands: a command that ends under the pointer stays among the running ones until the pointer leaves. */
type Row = ListedCommand & { readonly key: string; readonly isOnTop: boolean };

/** What the terminals run and ran; a click goes to a command in its terminal. */
@Component({
  selector: "nol-terminal-commands",
  templateUrl: "./commands.component.html",
  styleUrl: "./commands.component.css",
  imports: [ContextMenuTriggerDirective, MenuComponent, MenuItemComponent, SectionHeaderComponent, TooltipDirective],
  host: { "(pointerenter)": "isHeld.set(true)", "(pointerleave)": "isHeld.set(false)", "(keydown.arrowdown)": "step($event, 1)", "(keydown.arrowup)": "step($event, -1)" }
})
export class CommandsComponent {
  private static readonly sayMilliseconds: number = 2_000;
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly errors: ErrorHandler = inject(ErrorHandler);
  private readonly clipboard: ClipboardWriter = inject(ClipboardWriter);
  private readonly list: CommandList | null = CommandList.current;
  private readonly now: WritableSignal<number> = signal<number>(Date.now());
  private readonly rows: WritableSignal<readonly Row[]> = signal<readonly Row[]>([]);
  private readonly said: WritableSignal<{ readonly key: string; readonly text: string } | null> = signal<{ readonly key: string; readonly text: string } | null>(null);
  private saying: ReturnType<typeof setTimeout> | undefined = undefined;
  /** Rows don't move while the pointer is on the list. */
  protected readonly isHeld: WritableSignal<boolean> = signal<boolean>(false);
  protected readonly chosen: WritableSignal<Row | null> = signal<Row | null>(null);
  protected readonly sections: Signal<readonly { readonly label: string; readonly rows: readonly Row[] }[]> = computed(() => [
    { label: "Running", rows: this.rows().filter(t => t.isOnTop) },
    { label: "Earlier", rows: this.rows().filter(t => !t.isOnTop) }
  ].filter(t => t.rows.length > 0));

  public constructor() {
    const destroyRef: DestroyRef = inject(DestroyRef);
    const unfollow: (() => void) | undefined = this.list?.follow();
    destroyRef.onDestroy(() => {
      unfollow?.();
      clearTimeout(this.saying);
    });
    effect(() => {
      const listed: readonly Row[] = (this.list?.commands() ?? []).map(t => ({ ...t, key: `${t.sessionId} ${t.commandId}`, isOnTop: t.isRunning }));
      const isHeld: boolean = this.isHeld();
      untracked(() => {
        const shown: readonly Row[] = this.rows();
        this.now.set(Date.now());
        this.rows.set(!isHeld || shown.length === 0 ? listed : shown.map(t => ({ ...listed.find(u => u.key === t.key) ?? t, isOnTop: t.isOnTop })));
      });
    });
    effect(onCleanup => {
      if (!this.rows().some(t => t.isRunning))
        return;
      const ticking: ReturnType<typeof setInterval> = setInterval(() => this.now.set(Date.now()), 1_000);
      onCleanup(() => clearInterval(ticking));
    });
  }

  protected hasFailed(row: Row): boolean {
    return !Object.isNull(row.exitCode) && !Resources.stoppedExitCodes.includes(row.exitCode);
  }

  /** How long the command took or runs, or for a moment what was copied. */
  protected detailOf(row: Row): string {
    const said: { readonly key: string; readonly text: string } | null = this.said();
    if (said?.key === row.key)
      return said.text;
    const end: number | null = row.isRunning ? this.now() : row.endedAt;
    return Object.isNull(row.startedAt) || Object.isNull(end) ? "" : CommandsComponent.formatTime(Math.max(0, end - row.startedAt));
  }

  protected tooltipOf(row: Row): string {
    return [row.text, `In ${row.terminal}`, ...this.hasFailed(row) ? [`Failed with exit code ${row.exitCode}`] : []].filter(t => !Object.isNull(t)).join("\n");
  }

  protected goTo(row: Row | null): void {
    if (!Object.isNull(row))
      this.list?.goToAsync(row).catch((error: unknown) => this.errors.handleError(error));
  }

  protected copyCommand(row: Row | null): void {
    if (!Object.isNull(row) && !Object.isNull(row.text))
      this.clipboard.writeTextAsync(row.text).then(t => this.say(row, t ? "Copied" : Resources.copyFailed), (error: unknown) => this.errors.handleError(error));
  }

  protected copyOutput(row: Row | null): void {
    if (!Object.isNull(row))
      void this.list?.copyOutputAsync(row, this.clipboard).then(t => this.say(row, t));
  }

  protected step(event: Event, by: number): void {
    const rows: readonly HTMLElement[] = [...this.host.querySelectorAll<HTMLElement>(".row")];
    const at: number = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0)
      return;
    event.preventDefault();
    rows[at + by]?.focus();
  }

  private say(row: Row, text: string): void {
    this.said.set({ key: row.key, text });
    clearTimeout(this.saying);
    this.saying = setTimeout(() => this.said.set(null), CommandsComponent.sayMilliseconds);
  }

  private static formatTime(milliseconds: number): string {
    const seconds: number = Math.floor(milliseconds / 1_000);
    if (seconds === 0)
      return "";
    const minutes: number = Math.floor(seconds / 60);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
  }
}
