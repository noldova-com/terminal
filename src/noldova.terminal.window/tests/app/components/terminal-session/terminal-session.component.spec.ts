/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { FocusTrapFactory, type FocusTrap } from "@angular/cdk/a11y";
import { ChangeDetectorRef, ErrorHandler } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { JsonException } from "@noldova/context.json";
import { DockSide } from "@noldova/desktop.window";
import { EndedBy, TerminalExit, TerminalNames, TerminalPaneReference, TerminalSessions, TerminalVisibilityParams } from "@noldova/terminal.protocol";
import { describe, expect, it, onTestFinished, vi, type MockInstance } from "vitest";

import { TerminalSessionComponent } from "../../../../src/app/components/terminal-session/terminal-session.component.ts";
import type { ITerminalRestartTarget } from "../../../../src/app/interfaces/i-terminal-restart-target.ts";
import { TerminalTabKey } from "../../../../src/app/models/terminal-tab-key.ts";
import { TerminalBroadcast } from "../../../../src/app/services/terminal-broadcast.ts";
import { TerminalRestartTargets } from "../../../../src/app/services/terminal-restart-targets.ts";
import { RendererSwitch } from "../../../../src/app/services/renderer-switch.ts";
import { TerminalDockGrowths } from "../../../../src/app/services/terminal-dock-growths.ts";
import { TerminalFocus } from "../../../../src/app/services/terminal-focus.ts";
import { TerminalShownTabs } from "../../../../src/app/services/terminal-shown-tabs.ts";
import { TerminalRuntimeClient } from "../../../../src/app/services/terminal-runtime-client.ts";
import { TerminalStart } from "../../../../src/app/services/terminal-start.ts";
import { ErrorRecorder } from "../../../fixtures/error-recorder.fixture.ts";
import { FakeRuntime } from "../../../fixtures/fake-runtime.fixture.ts";
import { PaneHost } from "../../../fixtures/pane-host.fixture.ts";
import { ReachedKey } from "../../../fixtures/reached-key.fixture.ts";
import { SessionHost } from "../../../fixtures/session-host.fixture.ts";
import { SpecWait } from "../../../fixtures/spec-wait.fixture.ts";
import { TestField } from "../../../fixtures/test-field.fixture.ts";

class WaitOptions {
  public readonly interval: number;
  public readonly timeout: number;

  public constructor(interval: number, timeout: number) {
    this.interval = interval;
    this.timeout = timeout;
  }
}

const SOON: WaitOptions = new WaitOptions(1, SpecWait.milliseconds);

class DockCase {
  public readonly own: DockSide;
  public readonly maximized: DockSide | null;

  public constructor(own: DockSide, maximized: DockSide | null) {
    this.own = own;
    this.maximized = maximized;
  }
}

function addField(): HTMLInputElement {
  const field: HTMLInputElement = document.body.appendChild(document.createElement("input"));
  onTestFinished(() => field.remove());
  return field;
}

describe("TerminalSessionComponent", () => {
  it("shows its session and keeps its tab titled Terminal whatever the program calls itself", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.title = "vim notes.md";

    await host.attachedAsync();
    host.runtime.retitle("s1", "less log.txt");

    expect(host.runtime.context.sent(TerminalNames.attachMethod)).toEqual([{ sessionId: "s1", paneId: expect.any(String) }]);
    expect(host.runtime.context.updates).toEqual([]);
  });

  it("grows its tab's bottom dock once for a launch's minimum rows, as Noldova Desktop names the dock that holds it, in rem, a height at which the pane shows all those rows inside its screen's inset, until the ask is released", async () => {
    const release: () => void = TerminalDockGrowths.ask("s1", 30);
    try {
      const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
      SessionHost.dock(host, DockSide.Bottom);
      await host.attachedAsync();
      await vi.waitFor(() => expect(host.runtime.context.grownDocks).toHaveLength(1), SOON);
      await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(String.empty), SOON);

      const screen: HTMLElement = PaneHost.find(host.element, ".nol-terminal-pane-screen", HTMLElement);
      const minimum: number = host.runtime.context.grownDocks[0]?.minimum ?? 0;
      host.element.style.blockSize = `calc(${minimum}rem + 0.5px)`;
      await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime).split("x")[1]).toBe("30"), SOON);
      expect(host.runtime.context.grownDocks.map(t => t.tab)).toEqual(["terminal.session/s1"]);
      expect(Number.parseFloat(getComputedStyle(screen).paddingTop)).toBeGreaterThan(0);
      expect(host.runtime.context.releasedDocks).toEqual([]);
      release();
      expect([host.runtime.context.grownDocks.length, host.runtime.context.releasedDocks]).toEqual([1, ["terminal.session/s1"]]);
    }
    finally {
      release();
    }
  });

  it("grows no side dock, whose width would grow, for a launch's minimum rows", async () => {
    const release: () => void = TerminalDockGrowths.ask("s1", 30);
    try {
      const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
      SessionHost.dock(host, DockSide.Left);
      await host.attachedAsync();
      await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(String.empty), SOON);

      expect(host.runtime.context.grownDocks).toEqual([]);
    }
    finally {
      release();
    }
  });

  it("asks its tab group for an accent edge on the sides and bottom below the tab row while its terminal is picked, until it's dropped", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    await host.attachedAsync();
    const edges = (): readonly unknown[] => host.runtime.context.activeCallsOf("showViewAccentEdge");

    try {
      TerminalBroadcast.shared.toggle("s1");
      await host.settleAsync();
      const shown: readonly unknown[] = edges();
      const marked: boolean | undefined = host.element.querySelector("nol-terminal-pane")?.classList.contains("nol-terminal-pane-group-edge");
      TerminalBroadcast.shared.stop();
      await host.settleAsync();

      expect([shown, edges(), marked]).toEqual([[["terminal.session", ["Start", "End", "Bottom"], "s1", "Content"]], [], true]);
    }
    finally {
      TerminalBroadcast.shared.stop();
    }
  });

  it("stops its group's broadcast at once when its tab is dragged to another group and leaves one terminal behind", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.context.moveToGroup("terminal.session", "s1", "g1");
    await host.attachedAsync();
    const removals: (() => void)[] = [
      TerminalBroadcast.shared.addTab("terminal.session", "s2", { broadcastSessionId: () => "s2", broadcastGroup: () => "g1" }),
      TerminalBroadcast.shared.join("s2", { enterLineAsync: () => Promise.resolve(true) })
    ];

    try {
      TerminalBroadcast.shared.toggleGroup("g1");
      const on: string[] = [...TerminalBroadcast.shared.picked()].sort();
      host.runtime.context.moveToGroup("terminal.session", "s1", "g2");
      await host.settleAsync();

      expect([on, TerminalBroadcast.shared.isOn]).toEqual([["s1", "s2"], false]);
    }
    finally {
      TerminalBroadcast.shared.stop();
      for (const remove of removals)
        remove();
    }
  });

  it("as a document, asks its document's group for the accent edge while its terminal is picked, keeps only its top line, and stops its group's broadcast when dragged away from it", async () => {
    const back: () => void = TerminalStart.openAsDocuments();
    const removals: (() => void)[] = [];
    try {
      const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
      host.runtime.context.moveToGroup("terminal.document", "s1", "g1");
      await host.attachedAsync();
      removals.push(TerminalBroadcast.shared.addTab("terminal.document", "s2", { broadcastSessionId: () => "s2", broadcastGroup: () => "g1" }),
        TerminalBroadcast.shared.join("s2", { enterLineAsync: () => Promise.resolve(true) }));
      const edges = (): readonly unknown[] => host.runtime.context.activeCallsOf("showDocumentAccentEdge");

      TerminalBroadcast.shared.toggleGroup("g1");
      await host.settleAsync();
      const shown: [readonly unknown[], readonly unknown[], boolean | undefined] = [edges(), host.runtime.context.activeCallsOf("showViewAccentEdge"),
        host.element.querySelector("nol-terminal-pane")?.classList.contains("nol-terminal-pane-group-edge")];
      host.runtime.context.moveToGroup("terminal.document", "s1", "g2");
      await host.settleAsync();

      expect([shown, edges(), TerminalBroadcast.shared.isOn]).toEqual([[[["terminal.document", "s1", ["Start", "End", "Bottom"], "Content"]], [], true], [], false]);
    }
    finally {
      TerminalBroadcast.shared.stop();
      for (const remove of removals)
        remove();
      back();
    }
  });

  it("grows no dock for a launch's minimum rows while its tab is among the documents, where Noldova Desktop names no dock", async () => {
    const release: () => void = TerminalDockGrowths.ask("s1", 30);
    try {
      const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
      SessionHost.dock(host, null);
      await host.attachedAsync();
      await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(String.empty), SOON);

      expect(host.runtime.context.grownDocks).toEqual([]);
    }
    finally {
      release();
    }
  });

  it("grows the bottom dock for a launch's minimum rows once the person moves its tab there from a side dock", async () => {
    const release: () => void = TerminalDockGrowths.ask("s1", 30);
    try {
      const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
      SessionHost.dock(host, DockSide.Right);
      await host.attachedAsync();
      await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(String.empty), SOON);
      const beside: number = host.runtime.context.grownDocks.length;

      SessionHost.dock(host, DockSide.Bottom);

      await vi.waitFor(() => expect(host.runtime.context.grownDocks).toHaveLength(1), SOON);
      expect([beside, host.runtime.context.grownDocks.map(t => t.tab), host.runtime.context.callsOf("viewDockOf")])
        .toEqual([0, ["terminal.session/s1"], [["terminal.session", "s1"]]]);
    }
    finally {
      release();
    }
  });

  it("tells whether its tab is in view as its page shows and hides, and takes a focus asked for while hidden once its page shows, not before", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    const shown = TerminalShownTabs.of("s1");
    await host.startAsync();
    const field: HTMLInputElement = TestField.add();
    field.focus();
    const seen: boolean[] = [shown()];

    host.shown.set(false);
    seen.push(shown());
    TerminalFocus.find("s1")?.focusWhenShown();
    const whileHidden: Element | null = document.activeElement;
    host.shown.set(true);
    await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), SOON);
    seen.push(shown());
    host.fixture.destroy();
    seen.push(shown());

    expect([seen, whileHidden]).toEqual([[true, false, true, false], field]);
  });

  it("gives its terminal's WebGL renderer up and reports it as not visible once its page hides and leaves the screen, which gets no change detection until it shows again", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    await host.attachedAsync();
    const canvasOf = (): Element | null => host.element.querySelector(".xterm-screen canvas");
    await vi.waitFor(() => expect(canvasOf()).not.toBeNull(), SOON);
    const reports = (): readonly boolean[] => host.runtime.context.sent(TerminalNames.visibilityMethod).map(t => TerminalVisibilityParams.fromJson(t).isVisible);
    const page: ChangeDetectorRef = host.fixture.componentRef.injector.get(ChangeDetectorRef);

    host.shown.set(false);
    page.detach();
    await vi.waitFor(() => expect(reports().at(-1)).toBe(false), SOON);
    host.element.style.visibility = "hidden";
    await vi.waitFor(() => expect(canvasOf()).toBeNull(), SOON);
    host.element.style.visibility = "visible";
    host.shown.set(true);
    page.reattach();

    await vi.waitFor(() => expect([canvasOf() instanceof HTMLCanvasElement, reports().at(-1)]).toEqual([true, true]), SOON);
  });

  it("follows its page's shows and hides no more once it is closed", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    await host.attachedAsync();
    const show: MockInstance<RendererSwitch["show"]> = vi.spyOn(RendererSwitch.prototype, "show");
    onTestFinished(() => show.mockRestore());
    host.fixture.destroy();
    const sent: number = host.runtime.context.sent(TerminalNames.visibilityMethod).length;

    for (const isShown of [false, true]) {
      host.shown.set(isShown);
      TestBed.tick();
    }

    expect([show.mock.calls.length, host.runtime.context.sent(TerminalNames.visibilityMethod).length]).toEqual([0, sent]);
  });

  it("grows no dock for a terminal no launch asked rows for", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();

    await host.attachedAsync();
    await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(String.empty), SOON);

    expect(host.runtime.context.grownDocks).toEqual([]);
  });

  it("only detaches its terminal when its tab goes away without the person closing it, as on a reload or a move", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    await host.attachedAsync();

    host.fixture.destroy();

    expect(host.runtime.context.sent(TerminalNames.detachMethod).map(t => TerminalPaneReference.fromJson(t).sessionId)).toEqual(["s1"]);
    expect(host.runtime.context.sent(TerminalNames.closeMethod)).toEqual([]);
  });

  it("starts an ended shell again in its own tab, once however often it is clicked", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "pwsh", "C:\\work");
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), SOON);

    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();
    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();

    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended")).toBeNull(), SOON);
    expect(host.runtime.context.sent(TerminalNames.restartMethod)).toEqual([{ sessionId: "s1", size: { cols: expect.any(Number), rows: expect.any(Number) } }]);
    expect([host.runtime.context.opened, host.runtime.context.sent(TerminalNames.openMethod), host.runtime.attachCount]).toEqual([[], [], 1]);
  });

  it("opens a new tab when the runtime has forgotten its terminal", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), SOON);

    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();

    await vi.waitFor(() => expect(host.runtime.context.opened.map(t => [t.name, t.instance, t.title, t.options])).toEqual([
      ["terminal.session", "opened-1", "Bash", { icon: "attach_money" }]
    ]), SOON);
    expect(host.runtime.context.sent(TerminalNames.restartMethod)).toEqual([]);
  });

  it("logs a restart the runtime refuses, and can be clicked again", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work");
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    host.runtime.restartFailure = FakeRuntime.refusal("no shell found");
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), SOON);

    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();
    await vi.waitFor(() => expect(host.runtime.context.logs).toEqual(["The terminal could not start: no shell found"]), SOON);
    host.runtime.restartFailure = null;
    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();

    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended")).toBeNull(), SOON);
    expect(host.runtime.context.sent(TerminalNames.restartMethod)).toHaveLength(2);
  });

  it("doesn't offer to start an agent's ended shell again", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work", new TerminalExit(0, EndedBy.Exit), true);
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    await host.attachedAsync();

    await vi.waitFor(() => expect([Object.isNull(host.element.querySelector(".nol-terminal-pane-ended")), host.element.querySelector(".nol-terminal-pane-ended button")])
      .toEqual([false, null]), SOON);
    expect(host.element.querySelector(".nol-terminal-pane-ended")?.textContent).toContain("The shell exited with code 0.");
  });

  it("gives Broadcast Input its terminal while its tab is open, and none once it is gone", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    const tab: TerminalTabKey | null = TerminalTabKey.fromArguments({ tab: "view/terminal.session/s1" });
    await host.attachedAsync();
    const shown: string | null = TerminalBroadcast.shared.sessionOf(tab);
    host.fixture.destroy();

    expect([shown, TerminalBroadcast.shared.sessionOf(tab)]).toEqual(["s1", null]);
  });

  it("keeps its ended strip's Restart but offers none in the tab menu when it can't look its terminal up", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.context.handlers.set(TerminalNames.sessionsMethod, async () => { throw FakeRuntime.refusal("the runtime is restarting"); });
    await host.attachedAsync();

    await vi.waitFor(() => expect([host.runtime.context.sent(TerminalNames.sessionsMethod).length, Object.isUndefined(SessionHost.lastSize(host))])
      .toEqual([1, false]), SOON);
    await host.settleAsync();
    expect(SessionHost.tabMenuTarget()?.canRestart()).toBe(false);
    expect(host.runtime.context.logs).toEqual(["terminal.sessions failed: the runtime is restarting"]);
    host.runtime.exitSession("s1", 0);
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), SOON);
    expect(SessionHost.tabMenuTarget()?.canRestart()).toBe(false);
  });

  it("offers Restart in the tab menu only once the lookup says its terminal isn't an agent's", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work");
    let answer: () => void = () => undefined;
    const answered: Promise<void> = new Promise<void>(resolve => { answer = resolve; });
    host.runtime.context.handlers.set(TerminalNames.sessionsMethod, async () => {
      await answered;
      return new TerminalSessions(host.runtime.sessions).toJson();
    });
    await host.attachedAsync();
    await vi.waitFor(() => expect([host.runtime.context.sent(TerminalNames.sessionsMethod).length, Object.isUndefined(SessionHost.lastSize(host))])
      .toEqual([1, false]), SOON);

    expect(SessionHost.tabMenuTarget()?.canRestart()).toBe(false);
    answer();

    await vi.waitFor(() => expect(SessionHost.tabMenuTarget()?.canRestart()).toBe(true), SOON);
  });

  it("offers Restart in the tab menu for its own terminal only once its pane has loaded its terminal", async () => {
    const loads: ((faces: FontFace[]) => void)[] = [];
    vi.spyOn(document.fonts, "load").mockImplementation(() => new Promise<FontFace[]>(resolve => loads.push(resolve)));
    vi.spyOn(document.fonts, "check").mockReturnValue(false);
    const lookups = vi.spyOn(TerminalRuntimeClient.prototype, "isAgentTerminalAsync");
    try {
      const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
      host.runtime.addSession("s1", "bash", "/work");
      host.fixture.detectChanges();
      await vi.waitFor(() => expect([lookups.mock.results.length, loads.length]).toEqual([1, 2]), SOON);
      expect(await lookups.mock.results[0]?.value).toBe(false);

      expect(SessionHost.tabMenuTarget()?.canRestart()).toBe(false);
      for (const load of loads)
        load([]);

      await vi.waitFor(() => expect(SessionHost.tabMenuTarget()?.canRestart()).toBe(true), SOON);
    }
    finally {
      vi.restoreAllMocks();
    }
  });

  it("starts its running shell again in place from the tab menu, at the pane's size, and gives the pane the focus", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work");
    await host.attachedAsync();
    await vi.waitFor(() => expect(SessionHost.lastSize(host)).toBeDefined(), SOON);
    host.textarea.blur();

    expect(SessionHost.tabMenuTarget()?.canRestart()).toBe(true);
    await SessionHost.tabMenuTarget()?.restartAsync();

    expect(SessionHost.restartsOf(host).map(t => [t.sessionId, t.size])).toEqual([["s1", SessionHost.lastSize(host)]]);
    expect(document.activeElement).toBe(host.textarea);
    expect([host.runtime.context.opened, host.runtime.attachCount]).toEqual([[], 1]);
  });

  it("elevates its terminal from the tab menu at the pane's size, gives the pane the focus, logs a refusal, and is the terminal File's Elevate uses once focused", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work");
    await host.attachedAsync();
    await vi.waitFor(() => expect(SessionHost.lastSize(host)).toBeDefined(), SOON);
    host.textarea.blur();

    await SessionHost.tabMenuTarget()?.elevateAsync();
    host.textarea.blur();
    host.runtime.elevateFailure = FakeRuntime.refusal("only a person's own shell can");
    await SessionHost.tabMenuTarget()?.elevateAsync();

    expect(host.runtime.context.sent(TerminalNames.elevateMethod)).toEqual([
      { sessionId: "s1", size: SessionHost.lastSize(host)?.toJson() }, { sessionId: "s1", size: SessionHost.lastSize(host)?.toJson() }
    ]);
    expect(document.activeElement).toBe(host.textarea);
    expect(host.runtime.context.logs).toContain("The terminal didn't become an admin shell: only a person's own shell can");
    expect(TerminalRestartTargets.findOrUsed(null)).toBe(SessionHost.tabMenuTarget());
  });

  it("starts its ended shell again from the tab menu", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work");
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended")).not.toBeNull(), SOON);

    await SessionHost.tabMenuTarget()?.restartAsync();

    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended")).toBeNull(), SOON);
    expect(host.runtime.context.sent(TerminalNames.restartMethod)).toEqual([{ sessionId: "s1", size: { cols: expect.any(Number), rows: expect.any(Number) } }]);
  });

  it("offers no Restart in the tab menu before its pane has loaded, for an agent's terminal, or once its tab is gone", async () => {
    // Its pane waits for the font first, so that the tab's menu opens before it has loaded.
    const check: MockInstance<typeof document.fonts.check> = vi.spyOn(document.fonts, "check").mockReturnValue(false);
    onTestFinished(() => check.mockRestore());
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work", null, true);
    host.fixture.detectChanges();
    expect(SessionHost.tabMenuTarget()?.canRestart() ?? false).toBe(false);
    await SessionHost.tabMenuTarget()?.restartAsync();
    await SessionHost.tabMenuTarget()?.elevateAsync();

    await host.attachedAsync();
    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.sessionsMethod)).toHaveLength(1), SOON);
    await host.settleAsync();
    expect(SessionHost.tabMenuTarget()?.canRestart()).toBe(false);
    host.fixture.destroy();

    expect(SessionHost.tabMenuTarget()).toBeUndefined();
    expect([host.runtime.context.sent(TerminalNames.restartMethod), host.runtime.context.sent(TerminalNames.elevateMethod)]).toEqual([[], []]);
  });

  it("shows its tab where it is from Toggle Terminal and gives its pane the focus, then from the pane gives the focus back and hides its dock", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work");
    await host.attachedAsync();
    const field: HTMLInputElement = TestField.add();
    field.focus();

    expect(await TerminalFocus.toggleAsync()).toBe(true);

    await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), SOON);
    expect(host.runtime.context.opened.map(t => [t.name, t.instance, t.title, t.options]))
      .toEqual([["terminal.session", "s1", "Bash", { icon: "attach_money" }]]);
    expect(host.runtime.context.hiddenDocks).toEqual([]);
    expect(await TerminalFocus.toggleAsync()).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(host.runtime.context.hiddenDocks).toEqual(["terminal.session/s1"]);
    host.fixture.destroy();
    expect(await TerminalFocus.toggleAsync()).toBe(false);
  });

  it("has its terminal's input as the first element a tab's choice focuses, while its shell runs and once it ended", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work");
    await host.attachedAsync();
    const trap: FocusTrap = TestBed.inject(FocusTrapFactory).create(host.element, true);

    expect(trap.focusFirstTabbableElement()).toBe(true);
    expect(document.activeElement).toBe(host.textarea);
    host.textarea.blur();
    host.runtime.exitSession("s1", 1);
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), SOON);
    expect(trap.focusFirstTabbableElement()).toBe(true);
    expect(document.activeElement).toBe(host.textarea);
    trap.destroy();
  });

  it("shows its tab and gives its pane the focus for a run that picks its terminal, and is passed by for another terminal", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.addSession("s1", "bash", "/work");
    await host.attachedAsync();
    const field: HTMLInputElement = TestField.add();
    field.focus();

    expect(await TerminalFocus.showAsync("s2")).toBe(false);
    expect(document.activeElement).toBe(field);
    expect(await TerminalFocus.showAsync("s1")).toBe(true);

    await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), SOON);
    expect(host.runtime.context.opened.map(t => [t.name, t.instance])).toEqual([["terminal.session", "s1"]]);
    host.fixture.destroy();
  });

  it("hands a malformed lookup answer to the window's error handler, rather than logging it as the runtime's refusal", async () => {
    const errors: ErrorRecorder = new ErrorRecorder();
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.handlers.set(TerminalNames.sessionsMethod, async () => ({ sessions: "none" }));
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create(runtime, [{ provide: ErrorHandler, useValue: errors }]);

    await host.attachedAsync();

    await vi.waitFor(() => expect(errors.errors.map(t => t instanceof JsonException)).toEqual([true]), SOON);
    expect([host.runtime.context.logs, SessionHost.tabMenuTarget()?.canRestart()]).toEqual([[], false]);
  });

  it("hands a malformed answer while it starts its shell again to the window's error handler", async () => {
    const errors: ErrorRecorder = new ErrorRecorder();
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "bash", "/work");
    runtime.exit = new TerminalExit(0, EndedBy.Exit);
    let listings: number = 0;
    runtime.context.handlers.set(TerminalNames.sessionsMethod, async () => ++listings === 1 ? new TerminalSessions(runtime.sessions).toJson() : { sessions: "none" });
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create(runtime, [{ provide: ErrorHandler, useValue: errors }]);
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), SOON);

    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();

    await vi.waitFor(() => expect(errors.errors.map(t => t instanceof JsonException)).toEqual([true]), SOON);
    expect([host.runtime.context.logs, SessionHost.restartsOf(host)]).toEqual([[], []]);
  });

  it("hands a lookup failure without the runtime's refusal code, such as a defect's TypeError, to the window's error handler, rather than logging it", async () => {
    const errors: ErrorRecorder = new ErrorRecorder();
    const runtime: FakeRuntime = new FakeRuntime();
    const defect: TypeError = new TypeError("sessions is undefined");
    runtime.context.handlers.set(TerminalNames.sessionsMethod, async () => { throw defect; });
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create(runtime, [{ provide: ErrorHandler, useValue: errors }]);

    await host.attachedAsync();

    await vi.waitFor(() => expect(errors.errors).toEqual([defect]), SOON);
    expect(host.runtime.context.logs).toEqual([]);
  });

  it("hands a restart failure without the runtime's refusal code, such as a defect's TypeError, to the window's error handler, rather than logging it", async () => {
    const errors: ErrorRecorder = new ErrorRecorder();
    const runtime: FakeRuntime = new FakeRuntime();
    const defect: TypeError = new TypeError("size is undefined");
    runtime.addSession("s1", "bash", "/work");
    runtime.exit = new TerminalExit(0, EndedBy.Exit);
    runtime.restartFailure = defect;
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create(runtime, [{ provide: ErrorHandler, useValue: errors }]);
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), SOON);

    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();

    await vi.waitFor(() => expect(errors.errors).toEqual([defect]), SOON);
    expect(host.runtime.context.logs).toEqual([]);
  });

  it("logs a shell that could not start again", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    host.runtime.openFailure = FakeRuntime.refusal("no shell found");
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), SOON);

    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();

    await vi.waitFor(() => expect(host.runtime.context.logs).toEqual(["The terminal could not start: no shell found"]), SOON);
    expect(host.runtime.context.opened).toEqual([]);
  });

  it("as a document, asks for no dock, grows none, shows its document from Toggle Terminal, hides nothing, and restarts from its document tab", async () => {
    const takeBack: () => void = TerminalStart.openAsDocuments();
    const release: () => void = TerminalDockGrowths.ask("s1", 30);
    try {
      const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
      host.runtime.addSession("s1", "bash", "/work");
      SessionHost.dock(host, DockSide.Bottom);
      await host.attachedAsync();
      await vi.waitFor(() => expect(SessionHost.lastSize(host)).toBeDefined(), SOON);
      const field: HTMLInputElement = addField();
      field.focus();

      expect(await TerminalFocus.toggleAsync()).toBe(true);
      await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), SOON);
      expect(await TerminalFocus.toggleAsync()).toBe(true);
      const target: ITerminalRestartTarget | undefined = TerminalRestartTargets.find(TerminalTabKey.fromArguments({ tab: "document/terminal.document/s1" }));
      await target?.restartAsync();

      expect([host.runtime.context.callsOf("viewDockOf"), host.runtime.context.grownDocks, host.runtime.context.hiddenDocks]).toEqual([[], [], []]);
      expect(host.runtime.context.opened.map(t => [t.name, t.instance, t.title, t.options])).toEqual([["terminal.document", "s1", "Bash", { imageGlyph: "attach_money" }]]);
      expect(SessionHost.tabMenuTarget()).toBeUndefined();
      expect(SessionHost.restartsOf(host).map(t => t.sessionId)).toEqual(["s1"]);
      host.fixture.destroy();
    }
    finally {
      release();
      takeBack();
    }
  });

  it("leaves Esc to the window only while its own dock is maximized, and gives the shell Esc while another dock or none is, or once its tab moves out", async () => {
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    SessionHost.dock(host, DockSide.Bottom);
    await host.attachedAsync();
    const reached: ReachedKey[] = [];

    for (const docks of [new DockCase(DockSide.Bottom, null), new DockCase(DockSide.Bottom, DockSide.Left), new DockCase(DockSide.Bottom, DockSide.Bottom),
      new DockCase(DockSide.Right, DockSide.Bottom)]) {
      SessionHost.dock(host, docks.own);
      host.runtime.context.maximized.set(docks.maximized);
      host.fixture.detectChanges();
      reached.push(...host.pressAll([{ key: "Escape", code: "Escape", keyCode: 27 }]));
    }

    await vi.waitFor(() => expect(host.inputs).toEqual(["\u001b", "\u001b", "\u001b"]), SOON);
    expect(reached).toEqual([new ReachedKey("Escape", false)]);
  });
});
