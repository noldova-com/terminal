/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Component, computed, DestroyRef, effect, ElementRef, ErrorHandler, inject, Injector, input, signal, untracked, viewChild, type InputSignal, type Signal, type WritableSignal } from "@angular/core";
import { AccentEdgeReach, DockSide, WindowPartTokens, type IWindowPartContext } from "@noldova/desktop.window";
import { TerminalNames, type TerminalSize } from "@noldova/terminal.protocol";

import { Resources } from "../../../resources.ts";
import type { ITerminalBroadcastTarget } from "../../interfaces/i-terminal-broadcast-target.ts";
import type { ITerminalFocusTarget } from "../../interfaces/i-terminal-focus-target.ts";
import type { ITerminalRestartTarget } from "../../interfaces/i-terminal-restart-target.ts";
import { CommandNotices } from "../../services/command-notices.ts";
import { TerminalBroadcast } from "../../services/terminal-broadcast.ts";
import { TerminalDockGrowths } from "../../services/terminal-dock-growths.ts";
import { TerminalFocus } from "../../services/terminal-focus.ts";
import { TerminalRuntimeClient } from "../../services/terminal-runtime-client.ts";
import { TerminalRestartTargets } from "../../services/terminal-restart-targets.ts";
import { TerminalShownTabs } from "../../services/terminal-shown-tabs.ts";
import { TerminalStart } from "../../services/terminal-start.ts";
import { TerminalTabs } from "../../services/terminal-tabs.ts";
import { TerminalPaneComponent } from "../terminal-pane/terminal-pane.component.ts";

@Component({
  selector: "nol-terminal-session",
  templateUrl: "./terminal-session.component.html",
  styleUrl: "./terminal-session.component.css",
  imports: [TerminalPaneComponent],
  host: { "(focusin)": "enter($event)" }
})
export class TerminalSessionComponent implements ITerminalRestartTarget, ITerminalFocusTarget, ITerminalBroadcastTarget {
  private static readonly noDock: Signal<DockSide | null> = signal<DockSide | null>(null).asReadonly();

  private readonly isOwnTerminal: WritableSignal<boolean> = signal<boolean>(false);
  private readonly context: IWindowPartContext = inject(WindowPartTokens.context);
  private readonly client: TerminalRuntimeClient = new TerminalRuntimeClient(this.context);
  private readonly pane: Signal<TerminalPaneComponent | undefined> = viewChild(TerminalPaneComponent);
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly errors: ErrorHandler = inject(ErrorHandler);
  private readonly shown: Signal<boolean> = inject(WindowPartTokens.shown);
  private isRestarting: boolean = false;

  protected readonly isRestartable: WritableSignal<boolean> = signal<boolean>(true);
  public readonly instance: InputSignal<string> = input.required<string>();
  public readonly title: InputSignal<string> = input<string>(Resources.panelTitle);

  private readonly dock: Signal<Signal<DockSide | null>> = computed(() =>
    TerminalStart.opensAsDocuments ? TerminalSessionComponent.noDock : this.context.viewDockOf(TerminalNames.sessionView, this.instance()));
  private readonly group: Signal<Signal<string | null>> = computed(() =>
    TerminalStart.opensAsDocuments ? this.context.documentGroupOf(Resources.sessionDocument, this.instance()) : this.context.viewGroupOf(TerminalNames.sessionView, this.instance()));

  protected readonly isDockMaximized: Signal<boolean> = computed(() => {
    const side: DockSide | null = this.context.maximizedDock();
    return !Object.isNull(side) && side === this.dock()();
  });

  public constructor() {
    effect(() => {
      const sessionId: string = this.instance();
      untracked(() => {
        this.isOwnTerminal.set(false);
        this.client.isAgentTerminalAsync(sessionId).then(t => {
          this.isRestartable.set(!t);
          this.isOwnTerminal.set(!t);
        }, (error: unknown) => {
          if (TerminalRuntimeClient.isRefusal(error))
            this.context.log(Resources.formatRequestFailed(TerminalNames.sessionsMethod, error));
          else
            this.errors.handleError(error);
        });
      });
    });
    effect(onCleanup => onCleanup(TerminalRestartTargets.add(TerminalTabs.kind, this.instance(), this)));
    effect(onCleanup => onCleanup(TerminalBroadcast.shared.addTab(TerminalTabs.kind, this.instance(), this)));
    effect(() => {
      this.group()();
      untracked(() => TerminalBroadcast.shared.prune());
    });
    effect(onCleanup => {
      const sessionId: string = this.instance();
      if (TerminalBroadcast.shared.picked().has(sessionId))
        onCleanup(untracked(() => TerminalStart.opensAsDocuments
          ? this.context.showDocumentAccentEdge(Resources.sessionDocument, sessionId, TerminalBroadcast.edgeSides, AccentEdgeReach.Content)
          : this.context.showViewAccentEdge(TerminalNames.sessionView, TerminalBroadcast.edgeSides, sessionId, AccentEdgeReach.Content)));
    });
    effect(onCleanup => onCleanup(TerminalShownTabs.add(this.instance(), this.shown)));
    inject(DestroyRef).onDestroy(CommandNotices.followTab(this.instance, this.shown, inject(Injector)));
    effect(() => {
      const sessionId: string = this.instance();
      const pane: TerminalPaneComponent | undefined = this.pane();
      if (!Object.isUndefined(pane) && pane.rowHeight() > 0 && this.dock()() === DockSide.Bottom)
        untracked(() => TerminalDockGrowths.grow(sessionId, rows => this.context.growViewDock(TerminalNames.sessionView,
          pane.heightFor(rows) / Number.parseFloat(getComputedStyle(document.documentElement).fontSize), sessionId)));
    });
    inject(DestroyRef).onDestroy(TerminalFocus.add(this));
  }

  public contains(element: Element | null): boolean {
    return this.host.contains(element);
  }

  public isFor(sessionId: string): boolean {
    return untracked(this.instance) === sessionId;
  }

  public async showAsync(): Promise<boolean> {
    await this.client.openTabsAsync([this.instance()]);
    this.pane()?.focusWhenShown();
    return true;
  }

  public focusWhenShown(): void {
    this.pane()?.focusWhenShown();
  }

  public hideDock(): void {
    if (!TerminalStart.opensAsDocuments)
      this.context.hideViewDock(TerminalNames.sessionView, untracked(this.instance));
  }

  public broadcastSessionId(): string | null {
    return untracked(this.instance);
  }

  public broadcastGroup(): string | null {
    return this.group()();
  }

  public canRestart(): boolean {
    return untracked(this.isOwnTerminal) && !Object.isNull((this.pane()?.size ?? null));
  }

  public async restartAsync(): Promise<void> {
    const size: TerminalSize | null = this.pane()?.size ?? null;
    if (Object.isNull(size))
      return;
    await this.restartAtAsync(size);
    this.pane()?.focus();
  }

  public async elevateAsync(): Promise<void> {
    const size: TerminalSize | null = this.pane()?.size ?? null;
    if (Object.isNull(size))
      return;
    try {
      await this.client.elevateAsync(this.instance(), size);
    }
    catch (error) {
      this.context.log(Resources.formatElevateFailed(error));
    }
    this.pane()?.focus();
  }

  protected enter(event: FocusEvent): void {
    TerminalFocus.enter(this, event.relatedTarget);
    TerminalRestartTargets.use(this);
  }

  protected async restartAtAsync(size: TerminalSize): Promise<void> {
    if (this.isRestarting)
      return;
    this.isRestarting = true;
    try {
      const sessionId: string = await this.client.restartAsync(this.instance(), size);
      if (sessionId !== this.instance())
        await this.client.openTabsAsync([sessionId]);
    }
    catch (error) {
      if (TerminalRuntimeClient.isRefusal(error))
        this.context.log(Resources.formatOpenFailed(error));
      else
        this.errors.handleError(error);
    }
    finally {
      this.isRestarting = false;
    }
  }
}
