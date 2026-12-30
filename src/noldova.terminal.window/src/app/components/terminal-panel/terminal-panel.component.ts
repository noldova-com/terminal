/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { LiveAnnouncer } from "@angular/cdk/a11y";
import { Component, computed, DestroyRef, effect, ElementRef, ErrorHandler, inject, signal, untracked, viewChild, type Signal, type WritableSignal } from "@angular/core";
import { AccentEdgeReach, WindowPartTokens, type DockSide, type IWindowPartContext } from "@noldova/desktop.window";
import { TerminalSize } from "@noldova/terminal.protocol";
import { ButtonComponent, ButtonVariant } from "@noldova/ui.components.angular";

import { Resources } from "../../../resources.ts";
import type { ITerminalBroadcastTarget } from "../../interfaces/i-terminal-broadcast-target.ts";
import type { ITerminalFocusTarget } from "../../interfaces/i-terminal-focus-target.ts";
import type { ITerminalRestartTarget } from "../../interfaces/i-terminal-restart-target.ts";
import { TerminalBroadcast } from "../../services/terminal-broadcast.ts";
import { TerminalFocus } from "../../services/terminal-focus.ts";
import { TerminalRuntimeClient } from "../../services/terminal-runtime-client.ts";
import { TerminalRestartTargets } from "../../services/terminal-restart-targets.ts";
import { TerminalPaneComponent } from "../terminal-pane/terminal-pane.component.ts";

@Component({
  selector: "nol-terminal-panel",
  templateUrl: "./terminal-panel.component.html",
  styleUrl: "./terminal-panel.component.css",
  imports: [ButtonComponent, TerminalPaneComponent],
  host: { "(focusin)": "enter($event)" }
})
export class TerminalPanelComponent implements ITerminalRestartTarget, ITerminalFocusTarget, ITerminalBroadcastTarget {
  private readonly context: IWindowPartContext = inject(WindowPartTokens.context);
  private readonly client: TerminalRuntimeClient = new TerminalRuntimeClient(this.context);
  private readonly pane: Signal<TerminalPaneComponent | undefined> = viewChild(TerminalPaneComponent);
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly shown: Signal<boolean> = inject(WindowPartTokens.shown);
  private readonly group: Signal<string | null> = this.context.viewGroupOf(Resources.panelView);
  private readonly announcer: LiveAnnouncer = inject(LiveAnnouncer);
  private readonly errors: ErrorHandler = inject(ErrorHandler);
  private readonly report: (error: unknown) => void = this.errors.handleError.bind(this.errors);
  private hasStarted: boolean = false;
  private isRestarting: boolean = false;

  protected readonly resources: typeof Resources = Resources;
  protected readonly buttonVariant: typeof ButtonVariant = ButtonVariant;
  protected readonly sessionId: WritableSignal<string | null> = signal<string | null>(null);
  protected readonly failure: WritableSignal<string | null> = signal<string | null>(null);
  protected readonly openingSize: TerminalSize = new TerminalSize(Resources.openingColumns, Resources.openingRows);
  private readonly dock: Signal<DockSide | null> = this.context.viewDockOf(Resources.panelView);
  protected readonly isDockMaximized: Signal<boolean> = computed(() => {
    const side: DockSide | null = this.context.maximizedDock();
    return !Object.isNull(side) && side === this.dock();
  });

  public constructor() {
    effect(() => {
      if (this.shown() && !this.hasStarted) {
        this.hasStarted = true;
        untracked(() => void this.runAsync(async () => await this.client.findPanelTerminalAsync() ?? await this.client.openAsync(null, null, true)));
      }
    });
    inject(DestroyRef).onDestroy(TerminalRestartTargets.add(Resources.panelView, null, this));
    inject(DestroyRef).onDestroy(TerminalBroadcast.shared.addTab(Resources.panelView, null, this));
    effect(() => {
      this.group();
      untracked(() => TerminalBroadcast.shared.prune());
    });
    effect(onCleanup => {
      const sessionId: string | null = this.sessionId();
      if (!Object.isNull(sessionId) && TerminalBroadcast.shared.picked().has(sessionId))
        onCleanup(untracked(() => this.context.showViewAccentEdge(Resources.panelView, TerminalBroadcast.edgeSides, undefined, AccentEdgeReach.Content)));
    });
    inject(DestroyRef).onDestroy(TerminalFocus.add(this));
  }

  public contains(element: Element | null): boolean {
    return this.host.contains(element);
  }

  public isFor(sessionId: string): boolean {
    return untracked(this.sessionId) === sessionId;
  }

  public async showAsync(): Promise<boolean> {
    const pane: TerminalPaneComponent | undefined = this.pane();
    if (Object.isUndefined(pane))
      return false;
    if (!untracked(this.shown))
      this.context.showView(Resources.panelView);
    pane.focusWhenShown();
    return true;
  }

  public focusWhenShown(): void {
    this.pane()?.focusWhenShown();
  }

  public hideDock(): void {
    this.context.hideViewDock(Resources.panelView);
  }

  public broadcastSessionId(): string | null {
    return untracked(this.pane)?.sessionId() ?? null;
  }

  public broadcastGroup(): string | null {
    return this.group();
  }

  public canRestart(): boolean {
    return !Object.isNull(untracked(this.failure)) || !Object.isNull((this.pane()?.size ?? null));
  }

  public async restartAsync(): Promise<void> {
    await this.restartAtAsync(this.pane()?.size ?? this.openingSize);
    this.pane()?.focus();
  }

  public async elevateAsync(): Promise<void> {
    const sessionId: string | null = this.sessionId();
    if (Object.isNull(sessionId))
      return;
    try {
      await this.client.elevateAsync(sessionId, this.pane()?.size ?? this.openingSize);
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
    const ended: string | null = this.sessionId();
    await this.runAsync(() => Object.isNull(ended) ? this.client.openAsync(null, null, true) : this.client.restartAsync(ended, size, true)).finally(() => {
      this.isRestarting = false;
    });
  }

  private async runAsync(start: () => Promise<string>): Promise<void> {
    try {
      this.sessionId.set(await start());
      this.failure.set(null);
    }
    catch (error) {
      if (!TerminalRuntimeClient.isRefusal(error)) {
        this.report(error);
        return;
      }
      const text: string = Resources.formatOpenFailed(error);
      this.context.log(text);
      this.failure.set(text);
      this.announcer.announce(text).catch(this.report);
    }
  }
}
