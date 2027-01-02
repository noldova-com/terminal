/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ContentPadding, DocumentContribution, type CommandContribution, type IWindowPartContext, type MenuRowContribution } from "@noldova/desktop.window";
import { ArgumentException } from "@noldova/context.exceptions";
import { JsonException, type JsonValue } from "@noldova/context.json";
import { EndedBy, TerminalExit, TerminalName, TerminalNames, TerminalOpenParams, TerminalRestoreParams, TerminalShellKind, TerminalSummary } from "@noldova/terminal.protocol";
import { afterEach, describe, expect, it, type MockInstance, vi } from "vitest";

import menus from "@noldova/terminal/menus.json" with { type: "json" };

import { TerminalFeature } from "../../../src/app/enums/terminal-feature.ts";
import { TerminalPanelComponent } from "../../../src/app/components/terminal-panel/terminal-panel.component.ts";
import { TerminalSessionComponent } from "../../../src/app/components/terminal-session/terminal-session.component.ts";
import { LaunchPartInactiveException } from "../../../src/app/exceptions/launch-part-inactive.exception.ts";
import type { IPaneActions } from "../../../src/app/interfaces/i-pane-actions.ts";
import type { ITerminalFocusTarget } from "../../../src/app/interfaces/i-terminal-focus-target.ts";
import type { ITerminalRestartTarget } from "../../../src/app/interfaces/i-terminal-restart-target.ts";
import type { LaunchedTerminal } from "../../../src/app/models/launched-terminal.ts";
import { TerminalEnd } from "../../../src/app/models/terminal-end.ts";
import { TerminalLaunch } from "../../../src/app/models/terminal-launch.ts";
import { PaneActions } from "../../../src/app/services/pane-actions.ts";
import { TerminalConnection } from "../../../src/app/services/terminal-connection.ts";
import { TerminalFocus } from "../../../src/app/services/terminal-focus.ts";
import { TerminalLauncher } from "../../../src/app/services/terminal-launcher.ts";
import { TerminalListener } from "../../../src/app/services/terminal-listener.ts";
import { TerminalNew } from "../../../src/app/services/terminal-new.ts";
import { TerminalOwners } from "../../../src/app/services/terminal-owners.ts";
import { TerminalPart } from "../../../src/app/services/terminal-part.ts";
import { TerminalRestartTargets } from "../../../src/app/services/terminal-restart-targets.ts";
import { TerminalRuntimeClient } from "../../../src/app/services/terminal-runtime-client.ts";
import { TerminalStart } from "../../../src/app/services/terminal-start.ts";
import { TerminalStartFolder } from "../../../src/app/services/terminal-start-folder.ts";
import { TerminalTabs } from "../../../src/app/services/terminal-tabs.ts";
import { TerminalToggle } from "../../../src/app/services/terminal-toggle.ts";
import { TerminalWindowPart } from "../../../src/app/services/terminal-window-part.ts";
import { Resources } from "../../../src/resources.ts";
import chatsMenus from "../../fixtures/chats-module/menus.json" with { type: "json" };
import chatsModule from "../../fixtures/chats-module/module.json" with { type: "json" };
import { FakeRuntime } from "../../fixtures/fake-runtime.fixture.ts";
import { HeldAnswer } from "../../fixtures/held-answer.fixture.ts";
import { HeldLayout } from "../../fixtures/held-layout.fixture.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";
import { UpdatedView } from "../../fixtures/updated-view.fixture.ts";

const PLUS_ROW = menus.groups[0]?.items?.[0];
const PLUS_ARGUMENTS: Readonly<Record<string, JsonValue>> | undefined = !Object.isUndefined(PLUS_ROW) && "arguments" in PLUS_ROW ? PLUS_ROW.arguments : undefined;

class ShellRowKey {
  public readonly label: string | null;
  public readonly key: string | null;

  public constructor(label: string | null, key: string | null) {
    this.label = label;
    this.key = key;
  }
}

class HeldListing {
  public readonly listing: HeldAnswer;
  public readonly isAsked: () => boolean;

  public constructor(listing: HeldAnswer, isAsked: () => boolean) {
    this.listing = listing;
    this.isAsked = isAsked;
  }
}

class ChatTerminalArguments {
  public readonly chat: string;
  public readonly tabGroup: string;
  public readonly shellId: string | null;

  public constructor(chat: string, tabGroup: string, shellId: string | null) {
    this.chat = chat;
    this.tabGroup = tabGroup;
    this.shellId = shellId;
  }
}

class MenuPlace {
  public readonly name: string;
  public readonly shows: string;

  public constructor(name: string, shows: string) {
    this.name = name;
    this.shows = shows;
  }
}

class OpenedShell {
  public readonly shellId: string | null;
  public readonly owner: string | null;

  public constructor(shellId: string | null, owner: string | null) {
    this.shellId = shellId;
    this.owner = owner;
  }
}

describe("TerminalWindowPart", () => {
  const parts: TerminalWindowPart[] = [];

  function createPart(): TerminalWindowPart {
    const part: TerminalWindowPart = new TerminalWindowPart();
    parts.push(part);
    return part;
  }

  afterEach(async () => {
    for (const part of parts.splice(0))
      await part.deactivateAsync();
    const served: IWindowPartContext | null = TerminalPart.context;
    if (!Object.isNull(served))
      TerminalPart.serve(served)();
  });

  function runRowAsync(runtime: FakeRuntime, row: MenuRowContribution | undefined, context: Readonly<Record<string, JsonValue>>): Promise<JsonValue> {
    return runtime.context.commands.find(t => t.name === row?.command)?.runAsync({ ...context, ...row?.commandArguments }) ?? Promise.resolve(null);
  }

  it("gives an app that asks for nothing only the terminal's own views, commands and keys, and asks the runtime for nothing more", async () => {
    const runtime: FakeRuntime = new FakeRuntime();

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.views.map(t => t.name)).toEqual(["terminal.panel", "terminal.session"]);
    expect(runtime.context.commands.map(t => [t.name, t.defaultKey?.text ?? null])).toEqual([
      ["terminal.new", "Ctrl+Shift+Backquote"], ["terminal.newWithShell", null], ["terminal.toggle", "Ctrl+Backquote"], ["terminal.restartShell", null]
    ]);
    expect([...runtime.context.menuGroups.keys()]).toEqual(["terminal.shellList"]);
    for (const member of ["registerDocument", "registerSettingsPage", "registerStatusBarItem", "registerTopBarAction", "provideMenuCount", "provideUndo"] as const)
      expect(runtime.context.callsOf(member)).toEqual([]);
    expect(runtime.context.requests.map(t => t.method)).toEqual([TerminalNames.windowStartedMethod, TerminalNames.shellsMethod, TerminalNames.restoreMethod,
      TerminalNames.showOwnerMethod, TerminalNames.sessionsMethod]);
  });

  it("draws its views and tabs edge to edge", () => {
    const part: TerminalWindowPart = createPart();

    expect([part.moduleId, part.padding]).toEqual(["terminal", "None"]);
  });

  it("registers the bottom panel, the bottom session tabs with their tab row, renamable in place, and its commands with their keys, which load the pane only when they show", async () => {
    const runtime: FakeRuntime = new FakeRuntime();

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.views.map(t => [t.name, t.title, t.icon, t.defaultSide, t.isShownByDefault, t.padding, t.hasInstances, t.tabRowPlace,
      t.isRenamable]))
      .toEqual([
        ["terminal.panel", "Terminal", "terminal", "Bottom", false, "None", false, null, false],
        ["terminal.session", "Terminal", "terminal", "Bottom", false, "None", true, "terminal.tabRow", true]
      ]);
    expect(runtime.context.views[1]?.name).toBe(TerminalNames.sessionView);
    expect(runtime.context.commands.map(t => [t.name, t.title, t.icon, t.defaultKey?.text ?? null])).toEqual([
      ["terminal.new", "New Terminal", "add", "Ctrl+Shift+Backquote"],
      ["terminal.newWithShell", "New Terminal with Shell", "add", null],
      ["terminal.toggle", "Toggle Terminal", "terminal", "Ctrl+Backquote"],
      ["terminal.restartShell", "Restart Terminal", "refresh", null]
    ]);
    expect(runtime.context.requests.map(t => t.method)).toEqual([TerminalNames.windowStartedMethod, TerminalNames.shellsMethod, TerminalNames.restoreMethod,
      TerminalNames.showOwnerMethod, TerminalNames.sessionsMethod]);
    expect(runtime.context.opened).toEqual([]);
    expect(await runtime.context.views[0]?.loadComponent()).toBe(TerminalPanelComponent);
    expect(await runtime.context.views[1]?.loadComponent()).toBe(TerminalSessionComponent);
  });

  it("reopens the tabs of the person's terminals the runtime still has, in the order they opened, but not the panel's, and ends none", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "bash", "/work");
    runtime.addSession("p1", "bash", "/work", null, false, true);
    runtime.addSession("a1", "bash", "/work", null, true);
    runtime.addSession("s2", "zsh", "/home/a", new TerminalExit(0, EndedBy.Exit));

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.opened.map(t => [t.name, t.instance, t.title, t.options])).toEqual([
      ["terminal.session", "s1", "Bash", { icon: "attach_money" }],
      ["terminal.session", "s2", "Zsh", { icon: "percent" }]
    ]);
    expect(runtime.context.sent(TerminalNames.closeMethod)).toEqual([]);
  });

  it("reopens a plain Terminal tab for a terminal whose shell the runtime no longer lists", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "fish", "/work");
    runtime.addSession("s2", "zsh", "/work");

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.opened.map(t => [t.instance, t.title, t.options])).toEqual([
      ["s1", "Terminal", { icon: "terminal" }],
      ["s2", "Zsh", { icon: "percent" }]
    ]);
    expect(runtime.context.logs).toEqual([]);
  });

  it("reopens plain Terminal tabs, and logs it, when the runtime can't list its terminals for their names", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "bash", "/work");
    runtime.sessionsFailure = new Error("The runtime is busy.");
    runtime.sessionsFailureFrom = 2;

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.opened.map(t => [t.instance, t.title, t.options])).toEqual([["s1", "Terminal", { icon: "terminal" }]]);
    expect(runtime.context.logs).toContain("The terminal tabs show no shell names, since the terminals could not be listed: The runtime is busy.");
  });

  it("activates once the runtime lists its terminals, with no wait of its own, their tabs titled with their shells' names", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "zsh", "/work");
    const listing: HeldAnswer = runtime.holdListings();

    const activation: Promise<void> = createPart().activateAsync(runtime.context);
    await vi.waitFor(() => expect(runtime.listingCount).toBe(1), { timeout: SpecWait.milliseconds });
    expect(runtime.context.opened).toEqual([]);
    listing.resolve(null);
    await activation;

    expect(runtime.context.opened.map(t => [t.instance, t.title, t.options])).toEqual([["s1", "Zsh", { icon: "percent" }]]);
    expect(runtime.context.updates).toEqual([]);
  });

  it("has the runtime open again the terminals the last run left open, at the opening size, and reopens their tabs but the panel's", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "bash", "/work");
    runtime.saved.push(
      new TerminalSummary("r1", "bash", "/work/src", String.empty, null, false, false, null, true, null, null, TerminalShellKind.Other),
      new TerminalSummary("r2", "bash", "/work", String.empty, null, false, true, null, true, null, null, TerminalShellKind.Other),
      new TerminalSummary("r3", "zsh", "/home/a", String.empty, null, false, false, null, true, null, null, TerminalShellKind.Other));

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.sent(TerminalNames.restoreMethod)).toEqual([{ size: { cols: 80, rows: 24 }, shellId: null, storedLimit: 104_857_600 }]);
    expect(runtime.context.opened.map(t => t.instance)).toEqual(["s1", "r1", "r3"]);
    expect(runtime.context.logs).toEqual([]);
  });

  it("has the runtime end the terminals the window launched without a tab before it reloaded, before an app can launch through it", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const answer: HeldAnswer = new HeldAnswer();
    runtime.context.handlers.set(TerminalNames.windowStartedMethod, async () => {
      await answer.promise;
      return null;
    });

    const activating: Promise<void> = createPart().activateAsync(runtime.context);
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.sessionsMethod)).toHaveLength(1), { timeout: SpecWait.milliseconds });
    const before: readonly unknown[] = [TerminalPart.context, runtime.context.views.length, runtime.context.commands.length,
      runtime.context.sent(TerminalNames.windowStartedMethod)];
    answer.resolve(null);
    await activating;

    expect(before).toEqual([null, 2, 4, [null]]);
    expect(TerminalPart.context).toBe(runtime.context);
  });

  it("serves no launch when it deactivates before the runtime answers its window's start", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const answer: HeldAnswer = new HeldAnswer();
    runtime.context.handlers.set(TerminalNames.windowStartedMethod, async () => {
      await answer.promise;
      return null;
    });
    const part: TerminalWindowPart = createPart();

    const activating: Promise<void> = part.activateAsync(runtime.context);
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.windowStartedMethod)).toEqual([null]), { timeout: SpecWait.milliseconds });
    await part.deactivateAsync();
    answer.resolve(null);
    await activating;

    expect(TerminalPart.context).toBeNull();
  });

  it("tells the runtime the owner the window shows as it starts, once the runtime answers the window's start, and again as the runtime reconnects", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const answer: HeldAnswer = new HeldAnswer();
    runtime.context.handlers.set(TerminalNames.windowStartedMethod, async () => {
      await answer.promise;
      return null;
    });
    const owners: TerminalOwners = TerminalOwners.provide(runtime.context, () => null);
    try {
      await owners.showAsync("example.chat/42");
      runtime.context.requests.splice(0);
      const part: TerminalWindowPart = createPart();

      const activating: Promise<void> = part.activateAsync(runtime.context);
      await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.sessionsMethod)).toHaveLength(1), { timeout: SpecWait.milliseconds });
      const before: readonly JsonValue[] = runtime.context.sent(TerminalNames.showOwnerMethod);
      answer.resolve(null);
      await activating;
      const started: readonly JsonValue[] = runtime.context.sent(TerminalNames.showOwnerMethod);
      await part.reconnectAsync();

      expect([before, started, runtime.context.sent(TerminalNames.showOwnerMethod)]).toEqual([[], [{ owner: "example.chat/42", isHidden: false }],
        [{ owner: "example.chat/42", isHidden: false }, { owner: "example.chat/42", isHidden: false }]]);
    }
    finally {
      await owners.removeAsync();
    }
  });

  it("tells the runtime the window shows no owner as it starts when no app shows one", async () => {
    const runtime: FakeRuntime = new FakeRuntime();

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.sent(TerminalNames.showOwnerMethod)).toEqual([{ owner: null, isHidden: false }]);
  });

  it("tells the runtime the window shows no owner as it starts while the window is hidden, though an app shows one", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const owners: TerminalOwners = TerminalOwners.provide(runtime.context, () => null);
    const visibility: MockInstance<() => DocumentVisibilityState> = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      await owners.showAsync("example.chat/42");
      runtime.context.requests.splice(0);

      await createPart().activateAsync(runtime.context);

      expect([TerminalOwners.shown, runtime.context.sent(TerminalNames.showOwnerMethod)]).toEqual(["example.chat/42", [{ owner: null, isHidden: true }]]);
    }
    finally {
      visibility.mockRestore();
      await owners.removeAsync();
    }
  });

  it("logs a shown owner the runtime can't be told of as the window starts, and still activates", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.handlers.set(TerminalNames.showOwnerMethod, () => Promise.reject(new Error("The runtime is gone.")));

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.logs).toEqual(["The runtime could not be told which owner's terminals this window shows: The runtime is gone."]);
    expect(TerminalPart.context).toBe(runtime.context);
  });

  it("logs a window start the runtime fails, and still activates", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.handlers.set(TerminalNames.windowStartedMethod, () => Promise.reject(new Error("The runtime is gone.")));

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.logs).toEqual(["The terminals this window launched without a tab before it reloaded could not be ended: The runtime is gone."]);
    expect(TerminalPart.context).toBe(runtime.context);
  });

  it("has the runtime forget the last run's terminals and reopens no tab while Restore terminals at start is off, as an app's defaults can set it, at activation and as the runtime reconnects", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.settings.set("terminal.restoreTerminals", false);
    runtime.addSession("s1", "bash", "/work");
    runtime.saved.push(new TerminalSummary("r1", "bash", "/work", String.empty, null, false, false, null, true, null, null, TerminalShellKind.Other));
    const part: TerminalWindowPart = createPart();

    await part.activateAsync(runtime.context);
    expect(await part.reconnectAsync()).toBe(true);

    const forget: JsonValue = { size: { cols: 80, rows: 24 }, shellId: null, storedLimit: 104_857_600, restores: false };
    expect([runtime.context.sent(TerminalNames.restoreMethod), runtime.context.opened, runtime.sessions.map(t => t.sessionId)]).toEqual([[forget, forget], [], ["s1"]]);
    expect(runtime.context.logs).toEqual([]);
  });

  it("logs terminals the runtime could not open again, and still reopens the tabs of those it has", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "bash", "/work");
    runtime.context.handlers.set(TerminalNames.restoreMethod, () => Promise.reject(new Error("The database is locked.")));

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.logs).toEqual(["The terminals the last run left open could not be opened again: The database is locked."]);
    expect(runtime.context.opened.map(t => t.instance)).toEqual(["s1"]);
  });

  it("logs terminal tabs it could not reopen, and still activates", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.handlers.set(TerminalNames.sessionsMethod, () => Promise.reject(new Error("The runtime is gone.")));

    await createPart().activateAsync(runtime.context);

    expect(runtime.context.logs).toEqual([
      "The terminal tabs could not be reopened, so their shells keep running without a tab: The runtime is gone."
    ]);
    expect(runtime.context.commands).toHaveLength(4);
  });

  describe("when an app shows terminals as documents", () => {
    let takeBack: () => void = () => undefined;

    function moveHere(runtime: FakeRuntime, sessionId: string): void {
      runtime.addSession(sessionId, "bash", "/work", null, false, false, null, true, null, "main");
      runtime.context.emit(TerminalNames.movedEvent, new TerminalSummary(sessionId, "bash", "/work", String.empty, null, false, false, null, true, null, "Bash",
        TerminalShellKind.Bash, false, false, "main").toJson());
    }

    /** Has the runtime give this window a terminal that belonged to none, and tell it so, at the given request of the method, as the real one does before it answers. */
    function takeTerminalAt(runtime: FakeRuntime, method: string, sessionId: string, request: number = 1): void {
      const answerAsync: ((parameters: JsonValue) => Promise<JsonValue>) | undefined = runtime.context.handlers.get(method);
      let requests: number = 0;
      runtime.context.handlers.set(method, async t => {
        // The runtime is another process, so its event never comes before the request was sent.
        await Promise.resolve();
        if (++requests === request)
          moveHere(runtime, sessionId);
        return await answerAsync?.(t) ?? null;
      });
    }

    afterEach(() => {
      takeBack();
    });

    it("registers the document with the terminal tab row and in-place rename in place of the dock's terminal view, so a saved dock terminal tab never shows", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();

      await createPart().activateAsync(runtime.context);

      const documents: DocumentContribution[] = runtime.context.callsOf("registerDocument").flatMap(t => t[0] instanceof DocumentContribution ? [t[0]] : []);
      expect(documents.map(t => [t.name, t.padding, t.tabRowPlace, t.isRenamable])).toEqual([["terminal.document", ContentPadding.None, "terminal.tabRow", true]]);
      expect(await documents[0]?.loadComponent()).toBe(TerminalSessionComponent);
      expect(runtime.context.views.map(t => t.name)).toEqual(["terminal.panel"]);
      expect([runtime.context.callsOf("onViewClosed"), runtime.context.callsOf("onTabRenamed").map(t => t[0])]).toEqual([[], ["terminal.document"]]);
    });

    it("registers no document while the app keeps terminals in the dock", async () => {
      const runtime: FakeRuntime = new FakeRuntime();

      await createPart().activateAsync(runtime.context);

      expect(runtime.context.callsOf("registerDocument")).toEqual([]);
      expect(runtime.context.views.map(t => t.name)).toEqual(["terminal.panel", "terminal.session"]);
      expect(runtime.context.callsOf("onTabRenamed").map(t => t[0])).toEqual(["terminal.session"]);
    });

    it.each([["MacIntel", "Mod+T"], ["Win32", "Ctrl+Shift+T"], ["Linux x86_64", "Ctrl+Shift+T"]])("opens a new terminal tab on %s with %s", async (platform, key) => {
      takeBack = TerminalStart.openAsDocuments();
      const system: MockInstance<() => string> = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      const runtime: FakeRuntime = new FakeRuntime();

      try {
        await createPart().activateAsync(runtime.context);
      }
      finally {
        system.mockRestore();
      }

      expect(runtime.context.commands.map(t => [t.name, t.defaultKey?.text ?? null])).toEqual([
        ["terminal.new", key], ["terminal.newWithShell", null], ["terminal.toggle", "Ctrl+Backquote"], ["terminal.restartShell", null]
      ]);
    });

    it.each([
      ["MacIntel", true, ["Mod+F", "Mod+G", "Mod+Shift+G", "Mod+Shift+K"]], ["Win32", true, ["Ctrl+Shift+F", null, null, "Ctrl+Shift+K"]],
      ["Linux x86_64", true, ["Ctrl+Shift+F", null, null, "Ctrl+Shift+K"]], ["MacIntel", false, [null, null, null, null]]
    ] as const)("gives an app that names Find its commands on %s, with keys only where its terminals are documents: %s", async (platform, areDocuments, keys) => {
      if (areDocuments)
        takeBack = TerminalStart.openAsDocuments();
      const withdraw: () => void = TerminalStart.offer(TerminalFeature.Find);
      const system: MockInstance<() => string> = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      const runtime: FakeRuntime = new FakeRuntime();
      try {
        await createPart().activateAsync(runtime.context);
      }
      finally {
        system.mockRestore();
        withdraw();
      }
      const commands: readonly CommandContribution[] = runtime.context.commands.slice(4);
      const ran: string[] = [];
      const pane: IPaneActions = { isShown: () => true, find: () => ran.push("find"), findNext: t => ran.push(t ? "up" : "down"), clear: () => ran.push("clear") };

      const isEnabled = (): readonly boolean[] => commands.map(t => t.isEnabled({}));
      const before: readonly boolean[] = isEnabled();
      for (const command of commands)
        await command.runAsync({});
      PaneActions.use(pane);
      const after: readonly boolean[] = isEnabled();
      for (const command of commands)
        await command.runAsync({});
      PaneActions.leave(pane);

      expect(commands.map(t => [t.name, t.defaultKey?.text ?? null])).toEqual(["terminal.find", "terminal.findNext", "terminal.findPrevious", "terminal.clear"].map((t, index) => [t, keys[index]]));
      expect([before, after, ran]).toEqual([[false, false, false, false], [true, true, true, true], ["find", "down", "up", "clear"]]);
    });

    it("opens a terminal as a document once the window's activation ends with none to reopen", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();

      await createPart().activateAsync(runtime.context);

      await vi.waitFor(() => expect(runtime.context.opened).toHaveLength(1), { timeout: SpecWait.milliseconds });
      expect(runtime.context.sent(TerminalNames.openMethod)).toHaveLength(1);
      expect(runtime.context.opened.map(t => [t.name, t.instance, t.title, t.options])).toEqual([["terminal.document", "opened-1", "Bash", { imageGlyph: "attach_money" }]]);
    });

    it("opens no new terminal when the layout holds a reopened one, an ended one too", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "zsh", "/home/a", new TerminalExit(0, EndedBy.Exit));
      runtime.context.layoutDocuments = ["s1"];

      await createPart().activateAsync(runtime.context);
      await vi.waitFor(() => expect(runtime.context.callsOf("listOpenDocumentsAsync")).toHaveLength(1), { timeout: SpecWait.milliseconds });
      await Promise.resolve();

      expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
      expect(runtime.context.opened.map(t => [t.name, t.instance])).toEqual([["terminal.document", "s1"]]);
      expect(runtime.context.forgotten).toEqual([]);
    });

    it("opens again a reopened terminal the layout didn't hold, and forgets the layout's tabs whose terminals are gone", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "bash", "/work");
      runtime.context.layoutDocuments = ["gone"];

      await createPart().activateAsync(runtime.context);

      await vi.waitFor(() => expect(runtime.context.opened).toHaveLength(2), { timeout: SpecWait.milliseconds });
      expect(runtime.context.opened.map(t => t.instance)).toEqual(["s1", "s1"]);
      expect(runtime.context.forgotten).toEqual(["gone"]);
      expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
    });

    it("opens none when its tabs could not be reopened, which it logs once", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.handlers.set(TerminalNames.sessionsMethod, () => Promise.reject(new Error("The runtime is gone.")));

      await createPart().activateAsync(runtime.context);

      expect(runtime.context.callsOf("listOpenDocumentsAsync")).toEqual([]);
      expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
      expect(runtime.context.logs).toEqual(["The terminal tabs could not be reopened, so their shells keep running without a tab: The runtime is gone."]);
    });

    it("opens none when the part deactivates before its activation ends", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.layoutDocuments = null;

      await createPart().activateAsync(runtime.context);
      await vi.waitFor(() => expect(runtime.context.callsOf("listOpenDocumentsAsync")).toHaveLength(1), { timeout: SpecWait.milliseconds });
      await Promise.resolve();

      expect([runtime.context.opened, runtime.context.sent(TerminalNames.openMethod), runtime.context.logs]).toEqual([[], [], []]);
    });

    it("logs open documents it could not list, and opens none", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.answer("listOpenDocumentsAsync", () => Promise.reject(new Error("The window is gone.")));

      await createPart().activateAsync(runtime.context);

      await vi.waitFor(() => expect(runtime.context.logs).toEqual(["The terminal tabs could not be reopened, so their shells keep running without a tab: The window is gone."]),
        { timeout: SpecWait.milliseconds });
      expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
    });

    it("logs a first terminal that can't open, and leaves the window without one", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.handlers.set(TerminalNames.openMethod, () => Promise.reject(new Error("No shell starts.")));

      await createPart().activateAsync(runtime.context);

      await vi.waitFor(() => expect(runtime.context.logs).toEqual(["The window opened without a terminal, as its first terminal could not open: No shell starts."]),
        { timeout: SpecWait.milliseconds });
      expect(runtime.context.opened).toEqual([]);
      expect(runtime.context.commands).toHaveLength(4);
    });

    it("ends a terminal when the person closes its document, forgets the document of a terminal that closed, and renames one in place", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "bash", "/work");
      runtime.addSession("s2", "bash", "/work");
      runtime.context.layoutDocuments = ["s1", "s2"];
      await createPart().activateAsync(runtime.context);

      runtime.context.closeDocumentTab("terminal.document", "s1");
      await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.closeMethod)).toEqual([{ sessionId: "s1" }]), { timeout: SpecWait.milliseconds });
      runtime.context.emit(TerminalNames.closedEvent, { sessionId: "s2" });
      runtime.context.renameTab("terminal.document", "s2", "Server");
      await vi.waitFor(() => expect(runtime.context.documentUpdates).toHaveLength(1), { timeout: SpecWait.milliseconds });

      expect(runtime.context.forgotten).toEqual(["s2"]);
      expect(runtime.context.closed).toEqual([]);
      expect(runtime.context.documentUpdates).toEqual([new UpdatedView("s2", { title: "Server" })]);
      expect(runtime.context.updates).toEqual([]);
    });

    it("restarts the terminal of the document tab the tab menu opened on", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      const restart: CommandContribution | undefined = runtime.context.commands.find(t => t.name === "terminal.restartShell");
      const restarted: string[] = [];
      const remove: () => void = TerminalRestartTargets.add("terminal.document", "s1", {
        canRestart: (): boolean => true,
        restartAsync: async (): Promise<void> => void restarted.push("s1")
      });

      try {
        expect([{ tab: "document/terminal.document/s1" }, { tab: "document/terminal.document/s2" }, { tab: "other/terminal.document/s1" }]
          .map(t => restart?.isApplicable(t))).toEqual([true, false, false]);
        await restart?.runAsync({ tab: "document/terminal.document/s1" });
      }
      finally {
        remove();
      }

      expect(restarted).toEqual(["s1"]);
    });

    it("opens a terminal from a terminal document's tab row right after that document", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "bash", "/work");
      runtime.context.layoutDocuments = ["s1"];
      await createPart().activateAsync(runtime.context);
      const add: CommandContribution | undefined = runtime.context.commands.find(t => t.name === "terminal.new");

      await add?.runAsync({ ...PLUS_ARGUMENTS, tabGroup: "g1", document: "terminal.document", instance: "s1" });

      expect(runtime.context.opened.map(t => [t.name, t.instance, t.options])).toEqual([
        ["terminal.document", "s1", { imageGlyph: "attach_money" }],
        ["terminal.document", "opened-1", { imageGlyph: "attach_money", after: "s1" }]
      ]);
    });

    it("with Restore terminals at start off, has the runtime forget the last run's terminals, and opens the terminals that still run again, as after a reload", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.settings.set("terminal.restoreTerminals", false);
      runtime.addSession("s1", "bash", "/work");
      runtime.context.layoutDocuments = ["s1"];

      await createPart().activateAsync(runtime.context);
      await HeldLayout.settleAsync();

      expect([runtime.context.opened.map(t => t.instance), runtime.context.forgotten]).toEqual([["s1"], []]);
      expect([runtime.context.sent(TerminalNames.restoreMethod), runtime.context.sent(TerminalNames.closeMethod)])
        .toEqual([[{ size: { cols: 80, rows: 24 }, shellId: null, storedLimit: 104_857_600, restores: false, keepsWindows: true }], []]);
    });

    it("opens the tabs of its own terminals and those of no window, but none of another window's, and its first terminal when it has none", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "bash", "/work", null, false, false, null, true, null, "main");
      runtime.addSession("s2", "bash", "/work", null, false, false, null, true, null, "window-2");
      runtime.addSession("s3", "bash", "/work");
      runtime.context.layoutDocuments = ["s1", "s3"];
      const next: FakeRuntime = new FakeRuntime();
      next.context.answer("windowKey", "window-3");
      next.addSession("s1", "bash", "/work", null, false, false, null, true, null, "main");

      await createPart().activateAsync(runtime.context);
      await HeldLayout.settleAsync();
      const own: readonly string[] = runtime.context.opened.map(t => t.instance);
      await createPart().activateAsync(next.context);
      await HeldLayout.settleAsync();

      expect([own, next.context.opened.map(t => t.instance)]).toEqual([["s1", "s3"], ["opened-1"]]);
    });

    it("opens the tab of a terminal that moves to it from a closed window, none for another window's, and logs one it can't open", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "bash", "/work", null, false, false, null, true, null, "main");
      runtime.context.layoutDocuments = ["s1"];
      await createPart().activateAsync(runtime.context);
      await HeldLayout.settleAsync();
      runtime.addSession("s2", "bash", "/work", null, false, false, null, true, null, "main");

      for (const [sessionId, key] of [["s3", "window-3"], ["s2", "main"]] as const)
        runtime.context.emit(TerminalNames.movedEvent, new TerminalSummary(sessionId, "bash", "/work", String.empty, null, false, false, null, true, null, "Bash",
          TerminalShellKind.Bash, false, false, key).toJson());
      runtime.context.emit(TerminalNames.movedEvent, { sessionId: 7 });
      await vi.waitFor(() => expect(runtime.context.opened.map(t => t.instance)).toEqual(["s1", "s2"]), { timeout: SpecWait.milliseconds });

      expect(runtime.context.logs).toHaveLength(1);
      expect(runtime.context.logs[0]).toMatch(/^A terminal of a closed window could not get its tab here: \S/u);
    });

    it("opens the tab of a terminal it takes as it starts once, and no first terminal beside it", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.layoutDocuments = ["s1"];
      takeTerminalAt(runtime, TerminalNames.restoreMethod, "s1");

      await createPart().activateAsync(runtime.context);
      await HeldLayout.settleAsync();

      expect([runtime.context.opened.map(t => t.instance), runtime.context.logs]).toEqual([["s1"], []]);
    });

    it("opens the tab of a terminal that moves to it while the layout loads only after that, and none once the terminal ended or the window went", async () => {
      takeBack = TerminalStart.openAsDocuments();
      for (const [ends, documents, expected] of [[false, [], ["s2"]], [true, ["s1"], ["s1"]], [false, null, []]] as const) {
        const runtime: FakeRuntime = new FakeRuntime();
        const layout: HeldLayout = new HeldLayout();
        runtime.context.answer("listOpenDocumentsAsync", () => layout.promise);
        if (ends)
          runtime.addSession("s1", "bash", "/work");
        await createPart().activateAsync(runtime.context);
        await HeldLayout.settleAsync();
        const before: readonly string[] = runtime.context.opened.map(t => t.instance);

        moveHere(runtime, "s2");
        await HeldLayout.settleAsync();
        const waiting: readonly string[] = runtime.context.opened.map(t => t.instance);
        if (ends)
          runtime.context.emit(TerminalNames.closedEvent, { sessionId: "s2" });
        await layout.answerAsync(documents);

        expect([waiting, runtime.context.opened.map(t => t.instance), runtime.context.sent(TerminalNames.openMethod)]).toEqual([before, expected, []]);
      }
    });

    it("with Restore terminals at start off, forgets the layout's tab of a terminal that is gone, and opens one new terminal", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.settings.set("terminal.restoreTerminals", false);
      runtime.context.layoutDocuments = ["gone"];

      await createPart().activateAsync(runtime.context);
      await HeldLayout.settleAsync();

      expect([runtime.context.opened.map(t => t.instance), runtime.context.forgotten]).toEqual([["opened-1"], ["gone"]]);
    });

    it("with Restore terminals at start off, keeps the tabs of the terminals the runtime still has, and forgets the tab of one that is gone", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.settings.set("terminal.restoreTerminals", false);
      runtime.addSession("s1", "bash", "/work");
      runtime.addSession("s2", "bash", "/work", new TerminalExit(0, EndedBy.Exit));
      runtime.context.layoutDocuments = ["s1", "s2", "gone"];

      await createPart().activateAsync(runtime.context);
      await HeldLayout.settleAsync();

      expect([runtime.context.opened.map(t => t.instance), runtime.context.forgotten]).toEqual([["s1", "s2"], ["gone"]]);
      expect([runtime.context.sent(TerminalNames.closeMethod), runtime.sessions.map(t => t.sessionId)]).toEqual([[], ["s1", "s2"]]);
    });

    it("forgets the tabs of terminals that are gone, but opens no first terminal, in an app that already takes New Terminal", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.layoutDocuments = ["gone"];
      const unregister: () => void = TerminalNew.provide(runtime.context, () => undefined);

      const part: TerminalWindowPart = createPart();
      try {
        await part.activateAsync(runtime.context);
        await HeldLayout.settleAsync();
        await part.reconnectAsync();
      }
      finally {
        unregister();
      }

      expect([runtime.context.opened, runtime.context.forgotten, runtime.context.sent(TerminalNames.openMethod)]).toEqual([[], ["gone"], []]);
      // The runtime hears that each window has its own terminals, also one that started again, and leaves the last run's alone.
      const told: JsonValue = { size: { cols: 80, rows: 24 }, shellId: null, storedLimit: 104_857_600, restores: null, keepsWindows: true };
      expect(runtime.context.sent(TerminalNames.restoreMethod)).toEqual([told, told]);
    });

    it.each([
      ["as it starts", TerminalNames.restoreMethod, 1, ["s2", "opened-1"]],
      ["with the first list, one for a tab's name", TerminalNames.sessionsMethod, 1, ["opened-1", "s2"]],
      ["as it connects again", TerminalNames.restoreMethod, 2, ["opened-1", "s2"]]
    ] as const)("opens the tab of a terminal no window was left to take, which it takes %s, once, in an app that already takes New Terminal", async (_name, method, request, expected) => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.layoutDocuments = ["gone"];
      runtime.saved.push(new TerminalSummary("last", "bash", "/work", String.empty, null, false, false, null, true, null, null, TerminalShellKind.Other));
      takeTerminalAt(runtime, method, "s2", request);
      const unregister: () => void = TerminalNew.provide(runtime.context, () => undefined);

      const part: TerminalWindowPart = createPart();
      try {
        await part.activateAsync(runtime.context);
        await HeldLayout.settleAsync();
        await runtime.context.commands.find(t => t.name === "terminal.newWithShell")?.runAsync({ shellId: "zsh" });
        await HeldLayout.settleAsync();
        await part.reconnectAsync();
        await HeldLayout.settleAsync();
      }
      finally {
        unregister();
      }

      expect([runtime.context.opened.map(t => t.instance), runtime.context.forgotten, runtime.context.logs]).toEqual([expected, ["gone"], []]);
      // The last run's saved terminals are neither opened nor forgotten.
      expect([runtime.context.sent(TerminalNames.restoreMethod).map(t => TerminalRestoreParams.fromJson(t).restores), runtime.saved.map(t => t.sessionId)])
        .toEqual([[null, null], ["last"]]);
    });

    it("opens a terminal closed while the layout loads neither again nor another in its place", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      const layout: HeldLayout = new HeldLayout();
      runtime.context.answer("listOpenDocumentsAsync", () => layout.promise);
      runtime.addSession("s1", "bash", "/work");
      await createPart().activateAsync(runtime.context);

      runtime.context.closeDocumentTab("terminal.document", "s1");
      await layout.answerAsync([]);

      expect(runtime.context.opened.map(t => t.instance)).toEqual(["s1"]);
      expect(runtime.context.sent(TerminalNames.closeMethod)).toEqual([{ sessionId: "s1" }]);
      expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
    });

    it("doesn't open again a terminal closed while the tabs' names are looked up last", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      const layout: HeldLayout = new HeldLayout();
      runtime.context.answer("listOpenDocumentsAsync", () => layout.promise);
      runtime.addSession("s1", "bash", "/work");
      runtime.addSession("s2", "bash", "/work");
      await createPart().activateAsync(runtime.context);
      // After the layout's answer the terminals are listed once to settle the tabs, then once for their names.
      const names: HeldAnswer = runtime.holdListings(t => t === 2);
      await layout.answerAsync([]);

      runtime.context.closeDocumentTab("terminal.document", "s1");
      names.resolve(null);
      await HeldLayout.settleAsync();

      expect(runtime.context.opened.map(t => t.instance)).toEqual(["s1", "s2", "s2"]);
      expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
    });

    it("keeps the tab of a terminal opened while the layout loads, and opens no other", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      const layout: HeldLayout = new HeldLayout();
      runtime.context.answer("listOpenDocumentsAsync", () => layout.promise);
      await createPart().activateAsync(runtime.context);

      await runtime.context.commands.find(t => t.name === "terminal.new")?.runAsync(null);
      await layout.answerAsync(["opened-1"]);

      expect([runtime.context.opened.map(t => t.instance), runtime.context.forgotten]).toEqual([["opened-1"], []]);
      expect(runtime.context.sent(TerminalNames.openMethod)).toHaveLength(1);
    });

    it.each([["before", true], ["after", false]] as const)("opens a first terminal when the shell the person asked for fails %s the layout loaded", async (_name, isBefore) => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      const layout: HeldLayout = new HeldLayout();
      runtime.context.answer("listOpenDocumentsAsync", () => layout.promise);
      await createPart().activateAsync(runtime.context);
      runtime.holdOpens();
      const asked: Promise<JsonValue> | undefined = runtime.context.commands.find(t => t.name === "terminal.newWithShell")?.runAsync({ shellId: "missing" });
      const failed: Promise<void> = expect(asked).rejects.toThrow("The shell missing was not found.");

      if (!isBefore)
        await layout.answerAsync([]);
      expect([runtime.context.opened, runtime.context.sent(TerminalNames.openMethod).length]).toEqual([[], 1]);
      runtime.releaseOpens();
      await failed;
      if (isBefore)
        await layout.answerAsync([]);
      await HeldLayout.settleAsync();

      expect([runtime.context.opened.map(t => t.instance), runtime.context.sent(TerminalNames.openMethod).length]).toEqual([["opened-1"], 2]);
    });

    it("opens a first terminal when the owner of the one asked for isn't shown any more once it opened", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      const owners: TerminalOwners = TerminalOwners.provide(runtime.context, () => null);
      try {
        await owners.showAsync("example.chat/42");
        const layout: HeldLayout = new HeldLayout();
        runtime.context.answer("listOpenDocumentsAsync", () => layout.promise);
        await createPart().activateAsync(runtime.context);
        runtime.holdOpens();
        const asked: Promise<JsonValue> | undefined = runtime.context.commands.find(t => t.name === "terminal.new")?.runAsync({ owner: "example.chat/42" });
        await layout.answerAsync([]);
        await owners.showAsync(null);
        runtime.releaseOpens();
        await asked;
        await HeldLayout.settleAsync();

        expect(runtime.context.sent(TerminalNames.openMethod).map(t => TerminalOpenParams.fromJson(t).owner)).toEqual(["example.chat/42", null]);
        expect(runtime.context.opened.map(t => t.instance)).toEqual(["opened-2"]);
      }
      finally {
        await owners.removeAsync();
      }
    });

    it("opens no other terminal once the person closed the one they asked for while the layout loaded", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      const layout: HeldLayout = new HeldLayout();
      runtime.context.answer("listOpenDocumentsAsync", () => layout.promise);
      await createPart().activateAsync(runtime.context);

      await runtime.context.commands.find(t => t.name === "terminal.new")?.runAsync(null);
      runtime.context.closeDocumentTab("terminal.document", "opened-1");
      await layout.answerAsync([]);

      expect([runtime.context.opened.map(t => t.instance), runtime.context.sent(TerminalNames.openMethod).length]).toEqual([["opened-1"], 1]);
    });

    it("keeps the tab an app opened, while the layout loads, for a terminal the window reopens none for", async () => {
      takeBack = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      const layout: HeldLayout = new HeldLayout();
      runtime.context.answer("listOpenDocumentsAsync", () => layout.promise);
      await createPart().activateAsync(runtime.context);

      runtime.addSession("l1", "bash", "/work", null, false, false, null, false);
      TerminalTabs.open(runtime.context, "l1", "Sign in", "terminal", null);
      await layout.answerAsync(["l1"]);

      expect([runtime.context.opened.map(t => t.instance), runtime.context.forgotten, runtime.context.sent(TerminalNames.openMethod)]).toEqual([["l1"], [], []]);
    });

    it("keeps its terminals documents when the app takes the request back while the window starts, and uses the dock from the next activation on", async () => {
      const release: () => void = TerminalStart.openAsDocuments();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "bash", "/work");
      const listing: HeldAnswer = runtime.holdListings(t => t === 1);

      const activation: Promise<void> = createPart().activateAsync(runtime.context);
      release();
      listing.resolve(null);
      await activation;
      await runtime.context.commands.find(t => t.name === "terminal.new")?.runAsync(null);
      runtime.context.emit(TerminalNames.closedEvent, { sessionId: "s1" });
      const next: FakeRuntime = new FakeRuntime();
      next.addSession("s1", "bash", "/work");
      await createPart().activateAsync(next.context);
      await HeldLayout.settleAsync();

      expect(new Set(runtime.context.opened.map(t => t.name))).toEqual(new Set(["terminal.document"]));
      expect([runtime.context.callsOf("listOpenDocumentsAsync").length, runtime.context.forgotten, runtime.context.closed]).toEqual([1, ["s1"], []]);
      expect(next.context.opened.map(t => [t.name, t.instance])).toEqual([["terminal.session", "s1"]]);
      expect([next.context.callsOf("registerDocument"), next.context.callsOf("listOpenDocumentsAsync")]).toEqual([[], []]);
    });

    it("keeps terminals in the dock, opening none at start, once the app takes the request back", async () => {
      TerminalStart.openAsDocuments()();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "bash", "/work");

      await createPart().activateAsync(runtime.context);
      await Promise.resolve();

      expect(runtime.context.opened.map(t => [t.name, t.instance])).toEqual([["terminal.session", "s1"]]);
      expect(runtime.context.callsOf("listOpenDocumentsAsync")).toEqual([]);
      expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
    });
  });

  it("ends a terminal's shell when the person closes its tab, and not the panel's, which runs beside it", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("p1", "bash", "/work", null, false, true);
    await createPart().activateAsync(runtime.context);
    await runtime.context.commands[0]?.runAsync(null);

    runtime.context.closeTab("terminal.session", "opened-1");

    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.closeMethod)).toEqual([{ sessionId: "opened-1" }]), { timeout: SpecWait.milliseconds });
    expect(runtime.context.opened.map(t => t.instance)).toEqual(["opened-1"]);
  });

  it("sends no close for a tab whose terminal the runtime has already forgotten", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);

    runtime.context.closeTab("terminal.session", "gone");

    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.sessionsMethod)).toHaveLength(2), { timeout: SpecWait.milliseconds });
    await Promise.resolve();
    expect([runtime.context.sent(TerminalNames.closeMethod), runtime.context.logs]).toEqual([[], []]);
  });

  it("leaves an agent's terminal running when the person closes its tab", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("a1", "bash", "/work", null, true);
    await createPart().activateAsync(runtime.context);

    runtime.context.closeTab("terminal.session", "a1");

    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.sessionsMethod)).toHaveLength(2), { timeout: SpecWait.milliseconds });
    await Promise.resolve();
    expect(runtime.context.sent(TerminalNames.closeMethod)).toEqual([]);
  });

  it("logs a shell it could not end when the person closed its tab", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.handlers.set(TerminalNames.closeMethod, () => Promise.reject(new Error("No terminal s9.")));
    await createPart().activateAsync(runtime.context);
    runtime.addSession("s9", "bash", "/work");

    runtime.context.closeTab("terminal.session", "s9");

    await vi.waitFor(() => expect(runtime.context.logs).toEqual(["The terminal's shell could not be ended when its tab closed: No terminal s9."]),
      { timeout: SpecWait.milliseconds });
  });

  it("shows a terminal from Toggle Terminal, and opens a new one in its own tab when none can show", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    const toggle: CommandContribution | undefined = runtime.context.commands.find(t => t.name === "terminal.toggle");
    let canShow: boolean = true;
    const target: ITerminalFocusTarget = { contains: () => false, isFor: () => false, showAsync: async () => canShow, focusWhenShown: () => undefined, hideDock: () => undefined };
    const remove: () => void = TerminalFocus.add(target);

    try {
      expect(await toggle?.runAsync(null)).toBeNull();
      expect(runtime.context.opened).toEqual([]);
      canShow = false;
      expect(await toggle?.runAsync(null)).toBeNull();
    }
    finally {
      remove();
    }

    expect(runtime.context.opened.map(t => [t.name, t.instance, t.title])).toEqual([["terminal.session", "opened-1", "Bash"]]);
  });

  it("runs the app's toggle from Toggle Terminal when it provides one, and shows or opens a terminal of the panel only when the app's declines", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    const toggle: CommandContribution | undefined = runtime.context.commands.find(t => t.name === "terminal.toggle");
    let handles: boolean = true;
    let appToggles: number = 0;
    let panelShows: number = 0;
    const target: ITerminalFocusTarget = { contains: () => false, isFor: () => false, showAsync: async () => ++panelShows > 1, focusWhenShown: () => undefined,
      hideDock: () => undefined };
    const remove: () => void = TerminalFocus.add(target);
    const unregister: () => void = TerminalToggle.provide(runtime.context, async () => {
      appToggles++;
      return handles;
    });

    try {
      expect(await toggle?.runAsync(null)).toBeNull();
      expect([appToggles, panelShows, runtime.context.opened.length]).toEqual([1, 0, 0]);
      handles = false;
      expect(await toggle?.runAsync(null)).toBeNull();
      expect(await toggle?.runAsync(null)).toBeNull();
    }
    finally {
      unregister();
      remove();
    }

    expect([appToggles, panelShows]).toEqual([3, 2]);
    expect(runtime.context.opened.map(t => [t.name, t.instance])).toEqual([["terminal.session", "opened-1"]]);
  });

  describe("with an app's New Terminal", () => {
    const unregisters: (() => void)[] = [];

    afterEach(() => {
      for (const unregister of unregisters.splice(0))
        unregister();
    });

    it("calls the app from New Terminal's key, the View menu, command search and the default shell's row, and opens no tab", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await vi.waitFor(() => expect(runtime.context.refreshedSettings).toEqual(["terminal.defaultShell"]), { timeout: SpecWait.milliseconds });
      let calls: number = 0;
      unregisters.push(TerminalNew.provide(runtime.context, async () => void calls++));
      const rows: readonly MenuRowContribution[] = runtime.context.menuGroups.get("terminal.shellList")?.({}) ?? [];

      expect(await runtime.context.commands[0]?.runAsync(null)).toBeNull();
      await runtime.context.commands[0]?.runAsync({});
      await runRowAsync(runtime, rows[0], {});

      expect([calls, runtime.context.sent(TerminalNames.openMethod), runtime.context.opened, runtime.context.logs]).toEqual([3, [], [], []]);
    });

    it("still opens a tab for New Terminal with a folder, shell, tab group or owner, a shell's row, + and Toggle Terminal's first open", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await vi.waitFor(() => expect(runtime.context.refreshedSettings).toEqual(["terminal.defaultShell"]), { timeout: SpecWait.milliseconds });
      let calls: number = 0;
      unregisters.push(TerminalNew.provide(runtime.context, () => void calls++));
      const rows: readonly MenuRowContribution[] = runtime.context.menuGroups.get("terminal.shellList")?.({ tabGroup: "g2" }) ?? [];
      const command: CommandContribution | undefined = runtime.context.commands[0];

      await command?.runAsync({ folder: "/work" });
      await command?.runAsync({ shellId: "zsh" });
      await command?.runAsync({ tabGroup: "g2" });
      await command?.runAsync({ owner: "example.chat/42" });
      await runRowAsync(runtime, rows[1], { tabGroup: "g2" });
      await command?.runAsync({ ...PLUS_ARGUMENTS, tabGroup: "g2" });
      await runtime.context.commands.find(t => t.name === "terminal.toggle")?.runAsync(null);

      expect([calls, runtime.context.sent(TerminalNames.openMethod).length]).toEqual([0, 7]);
    });

    it("has a runtime that started again open none of the last run's terminals once the app provides New Terminal, whatever the setting says", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.settings.set("terminal.restoreTerminals", true);
      const part: TerminalWindowPart = createPart();
      await part.activateAsync(runtime.context);
      runtime.saved.push(new TerminalSummary("r1", "bash", "/work", String.empty, null, false, false, null, true, null, null, TerminalShellKind.Other));
      unregisters.push(TerminalNew.provide(runtime.context, () => undefined));

      expect(await part.reconnectAsync()).toBe(true);

      expect([runtime.context.sent(TerminalNames.restoreMethod).length, runtime.sessions.map(t => t.sessionId), runtime.context.opened]).toEqual([1, [], []]);
    });

    it("has the runtime open none of the last run's terminals and reopens no tab when the app provides New Terminal before the part activates", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("s1", "bash", "/work");
      runtime.saved.push(new TerminalSummary("r1", "bash", "/work", String.empty, null, false, false, null, true, null, null, TerminalShellKind.Other));
      unregisters.push(TerminalNew.provide(runtime.context, () => undefined));

      await createPart().activateAsync(runtime.context);

      expect([runtime.context.sent(TerminalNames.restoreMethod), runtime.context.opened, runtime.sessions.map(t => t.sessionId)]).toEqual([[], [], ["s1"]]);
    });

    it("logs an app's New Terminal that fails, and opens no tab", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      unregisters.push(TerminalNew.provide(runtime.context, () => Promise.reject(new Error("The chat is closed."))));

      expect(await runtime.context.commands[0]?.runAsync(null)).toBeNull();

      expect([runtime.context.sent(TerminalNames.openMethod), runtime.context.opened]).toEqual([[], []]);
      expect(runtime.context.logs).toEqual(["New Terminal opened no terminal: the app's terminal failed: Error: The chat is closed."]);
    });

    it("opens a tab from New Terminal again once the app removes its provider", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      let calls: number = 0;
      const unregister: () => void = TerminalNew.provide(runtime.context, () => void calls++);
      unregisters.push(unregister);

      await runtime.context.commands[0]?.runAsync(null);
      unregister();
      await runtime.context.commands[0]?.runAsync(null);

      expect([calls, runtime.context.opened.map(t => t.instance)]).toEqual([1, ["opened-1"]]);
    });
  });

  it("opens a new terminal in its own tab, in the group Noldova Desktop chooses", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);

    expect(await runtime.context.commands[0]?.runAsync(null)).toBeNull();

    expect(runtime.context.sent(TerminalNames.openMethod)).toHaveLength(1);
    expect(runtime.context.opened.map(t => [t.name, t.instance, t.title, t.options]))
      .toEqual([["terminal.session", "opened-1", "Bash", { icon: "attach_money" }]]);
  });

  it("opens a new terminal in the group whose tab row asks for it, with the shell its shell menu row gives", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    await vi.waitFor(() => expect(runtime.context.refreshedSettings).toEqual(["terminal.defaultShell"]), { timeout: SpecWait.milliseconds });
    const rows: readonly MenuRowContribution[] = runtime.context.menuGroups.get("terminal.shellList")?.({ tabGroup: "g2" }) ?? [];

    await runRowAsync(runtime, rows[1], { tabGroup: "g2" });
    await runtime.context.commands[0]?.runAsync({ tabGroup: null });

    expect(rows.map(t => t.label)).toEqual(["Bash (default)", "Zsh"]);
    expect(runtime.context.sent(TerminalNames.openMethod).map(t => TerminalOpenParams.fromJson(t).shellId)).toEqual(["zsh", null]);
    expect(runtime.context.opened.map(t => [t.instance, t.title, t.options])).toEqual([
      ["opened-1", "Zsh", { icon: "percent", tabGroup: "g2" }],
      ["opened-2", "Bash", { icon: "attach_money" }]
    ]);
  });

  it("shows New Terminal's key only on the default shell's row, which follows the Default shell setting", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    await vi.waitFor(() => expect(runtime.context.refreshedSettings).toEqual(["terminal.defaultShell"]), { timeout: SpecWait.milliseconds });
    const keys: () => ShellRowKey[] = () => (runtime.context.menuGroups.get("terminal.shellList")?.({}) ?? [])
      .map(t => new ShellRowKey(t.label, runtime.context.commands.find(u => u.name === t.command)?.defaultKey?.label("win32") ?? null));

    const systemDefault: ShellRowKey[] = keys();
    runtime.context.settings.set("terminal.defaultShell", "zsh");

    expect([systemDefault, keys()]).toEqual([
      [new ShellRowKey("Bash (default)", "Ctrl+Shift+`"), new ShellRowKey("Zsh", null)],
      [new ShellRowKey("Bash", null), new ShellRowKey("Zsh (default)", "Ctrl+Shift+`")]
    ]);
  });

  it("opens the default shell from its row as New Terminal does, and keeps the other rows' command out of command search", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    await vi.waitFor(() => expect(runtime.context.refreshedSettings).toEqual(["terminal.defaultShell"]), { timeout: SpecWait.milliseconds });
    const rows: readonly MenuRowContribution[] = runtime.context.menuGroups.get("terminal.shellList")?.({}) ?? [];
    const withShell: CommandContribution | undefined = runtime.context.commands.find(t => t.name === "terminal.newWithShell");

    await runRowAsync(runtime, rows[0], {});

    expect(runtime.context.sent(TerminalNames.openMethod).map(t => TerminalOpenParams.fromJson(t).shellId)).toEqual([null]);
    expect(runtime.context.opened.map(t => t.title)).toEqual(["Bash"]);
    expect([null, { takesNewOwner: true }, rows[1]?.commandArguments ?? null].map(t => withShell?.isEnabled(t))).toEqual([false, false, true]);
    expect(runtime.context.commands[0]?.isEnabled(null)).toBe(true);
  });

  it("refuses a run of New Terminal with Shell without a shell id, which Noldova Desktop runs although it isn't enabled, and opens nothing", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    const withShell: CommandContribution | undefined = runtime.context.commands.find(t => t.name === "terminal.newWithShell");

    const refused: Promise<JsonValue> | undefined = withShell?.runAsync({ takesNewOwner: true });
    await expect(refused).rejects.toBeInstanceOf(ArgumentException);
    await expect(refused).rejects.toThrow("New Terminal with Shell needs a shell id. (Parameter 'shellId')");

    expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
  });

  it("lists the shells again, and logs it, when a shell its shell menu row gives can't open, and not when the default shell can't", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    await vi.waitFor(() => expect(runtime.context.refreshedSettings).toHaveLength(1), { timeout: SpecWait.milliseconds });
    const rows: readonly MenuRowContribution[] = runtime.context.menuGroups.get("terminal.shellList")?.({ tabGroup: "g2" }) ?? [];
    runtime.shells.splice(1, 1);
    runtime.openFailure = new Error("No shell zsh.");

    await expect(runRowAsync(runtime, rows[1], { tabGroup: "g2" })).rejects.toThrow("No shell zsh.");
    await vi.waitFor(() => expect(runtime.context.refreshedSettings).toHaveLength(2), { timeout: SpecWait.milliseconds });
    await expect(runtime.context.commands[0]?.runAsync(null)).rejects.toThrow("No shell zsh.");

    expect(runtime.context.menuGroups.get("terminal.shellList")?.({ tabGroup: "g2" }).map(t => t.label)).toEqual(["Bash (default)"]);
    expect(runtime.context.sent(TerminalNames.shellsMethod)).toHaveLength(2);
    expect(runtime.context.logs).toEqual(["A terminal could not open with the shell zsh, so the shell menu lists the shells again: No shell zsh."]);
    expect(runtime.context.opened).toEqual([]);
  });

  it("supplies the Default shell setting's options once the shells are listed", async () => {
    const runtime: FakeRuntime = new FakeRuntime();

    await createPart().activateAsync(runtime.context);

    await vi.waitFor(() => expect(runtime.context.settingOptions.get("terminal.defaultShell")?.({})?.map(t => t.value)).toEqual([String.empty, "bash", "zsh"]),
      { timeout: SpecWait.milliseconds });
  });

  it("opens a new terminal in the folder and with the shell its arguments give", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);

    await runtime.context.commands[0]?.runAsync({ folder: "/work/project", shellId: "zsh" });

    expect(runtime.context.sent(TerminalNames.openMethod))
      .toEqual([{ shellId: "zsh", folder: "/work/project", size: { cols: 80, rows: 24 }, storedLimit: 104_857_600, isPanelTerminal: false, owner: null, startsAtFit: true }]);
  });

  it("opens a new terminal in the start folder with the default shell when its arguments' folder and shell are null", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    const unregister: () => void = TerminalStartFolder.provide(runtime.context, () => "/work/project");

    try {
      await runtime.context.commands[0]?.runAsync({ folder: null, shellId: null });
    }
    finally {
      unregister();
    }

    expect(runtime.context.sent(TerminalNames.openMethod))
      .toEqual([{ shellId: null, folder: "/work/project", size: { cols: 80, rows: 24 }, storedLimit: 104_857_600, isPanelTerminal: false, owner: null, startsAtFit: true }]);
  });

  it("refuses arguments with a relative folder, a blank shell or a field it doesn't know, and opens nothing", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    const runAsync: (commandArguments: JsonValue) => Promise<JsonValue> = t => runtime.context.commands[0]?.runAsync(t) ?? Promise.resolve(null);

    const relative: Promise<JsonValue> = runAsync({ folder: "work" });
    await expect(relative).rejects.toBeInstanceOf(ArgumentException);
    await expect(relative).rejects.toThrow("The value must be an absolute path. (Parameter 'folder')");
    const blankShell: Promise<JsonValue> = runAsync({ shellId: " " });
    await expect(blankShell).rejects.toBeInstanceOf(ArgumentException);
    await expect(blankShell).rejects.toThrow("The value must not be blank. (Parameter 'shellId')");
    const blankGroup: Promise<JsonValue> = runAsync({ tabGroup: " " });
    await expect(blankGroup).rejects.toBeInstanceOf(ArgumentException);
    await expect(blankGroup).rejects.toThrow("The value must not be blank. (Parameter 'tabGroup')");
    await expect(runAsync({ cwd: "/work" })).rejects.toThrow(JsonException);

    expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
  });

  describe("with an app's owners", () => {
    const provided: TerminalOwners[] = [];

    afterEach(async () => {
      for (const owners of provided.splice(0))
        await owners.removeAsync();
    });

    function provide(runtime: FakeRuntime, newOwner: () => string | null): TerminalOwners {
      const owners: TerminalOwners = TerminalOwners.provide(runtime.context, newOwner);
      provided.push(owners);
      return owners;
    }

    function openedOwners(runtime: FakeRuntime): (string | null)[] {
      return runtime.context.sent(TerminalNames.openMethod).map(t => TerminalOpenParams.fromJson(t).owner);
    }

    it("reopens no tab, as the part activates with the owner already shown, for a terminal a run opened without one", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("c42", "bash", "/work", null, false, false, "example.chat/42");
      runtime.addSession("r42", "bash", "/work", null, false, false, "example.chat/42", false);
      await provide(runtime, () => null).showAsync("example.chat/42");

      await createPart().activateAsync(runtime.context);

      expect([TerminalOwners.shown, runtime.context.opened.map(t => t.instance)]).toEqual(["example.chat/42", ["c42"]]);
    });

    it("reopens no tab for an owned terminal after a reload, until the app shows its owner", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("c42", "bash", "/work", null, false, false, "example.chat/42");
      runtime.addSession("s1", "bash", "/work");

      await createPart().activateAsync(runtime.context);
      expect(runtime.context.opened.map(t => t.instance)).toEqual(["s1"]);
      await provide(runtime, () => null).showAsync("example.chat/42");

      expect(runtime.context.opened.map(t => t.instance)).toEqual(["s1", "c42"]);
    });

    it("opens the tabs of an owner the app showed before the part activated", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("c42", "bash", "/work", null, false, false, "example.chat/42");
      runtime.addSession("s1", "bash", "/work");
      await provide(runtime, () => null).showAsync("example.chat/42");
      const before: string[] = runtime.context.opened.map(t => t.instance);

      await createPart().activateAsync(runtime.context);

      expect([before, runtime.context.opened.map(t => t.instance)]).toEqual([[], ["c42", "s1"]]);
    });

    it("opens a terminal for the owner its arguments give, in a tab while the owner shows and hidden while it doesn't", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await provide(runtime, () => "example.chat/1").showAsync("example.chat/42");

      await runtime.context.commands[0]?.runAsync({ owner: "example.chat/42", tabGroup: "g2" });
      await runtime.context.commands[0]?.runAsync({ owner: "example.chat/7" });

      expect(openedOwners(runtime)).toEqual(["example.chat/42", "example.chat/7"]);
      expect(runtime.context.opened.map(t => [t.instance, t.tabGroup])).toEqual([["opened-1", "g2"]]);
      expect(runtime.sessions.map(t => [t.sessionId, t.owner])).toEqual([["opened-1", "example.chat/42"], ["opened-2", "example.chat/7"]]);
      expect(runtime.context.logs).toEqual([]);
    });

    function holdTabNames(runtime: FakeRuntime): HeldListing {
      const first: number = runtime.listingCount;
      const listing: HeldAnswer = runtime.holdListings(t => t === 1);
      return new HeldListing(listing, () => runtime.listingCount > first);
    }

    it("opens no tab for a terminal from + that the runtime closed by its owner while its tab waited, whatever else the runtime closes", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await vi.waitFor(() => expect(runtime.context.refreshedSettings).toEqual(["terminal.defaultShell"]), { timeout: SpecWait.milliseconds });
      await provide(runtime, () => "example.chat/42").showAsync("example.chat/42");
      const held: HeldListing = holdTabNames(runtime);

      const opening: Promise<JsonValue> | undefined = runtime.context.commands[0]?.runAsync({ ...PLUS_ARGUMENTS });
      await vi.waitFor(() => expect(held.isAsked()).toBe(true), { timeout: SpecWait.milliseconds });
      runtime.context.emit(TerminalNames.closedEvent, { sessionId: 7 });
      runtime.context.emit(TerminalNames.closedEvent, { sessionId: "opened-1" });
      held.listing.resolve(null);
      await opening;

      expect(openedOwners(runtime)).toEqual(["example.chat/42"]);
      expect(runtime.context.opened).toEqual([]);
      expect(runtime.context.logs).toHaveLength(1);
    });

    it("opens no tab for a terminal from + whose owner the app stopped showing while its tab waited", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await vi.waitFor(() => expect(runtime.context.refreshedSettings).toEqual(["terminal.defaultShell"]), { timeout: SpecWait.milliseconds });
      const owners: TerminalOwners = provide(runtime, () => "example.chat/42");
      await owners.showAsync("example.chat/42");
      const held: HeldListing = holdTabNames(runtime);

      const opening: Promise<JsonValue> | undefined = runtime.context.commands[0]?.runAsync({ ...PLUS_ARGUMENTS });
      await vi.waitFor(() => expect(held.isAsked()).toBe(true), { timeout: SpecWait.milliseconds });
      await owners.showAsync("example.chat/7");
      held.listing.resolve(null);
      await opening;

      expect(openedOwners(runtime)).toEqual(["example.chat/42"]);
      expect(runtime.context.opened).toEqual([]);
    });

    it("logs a terminal from + for a new owner the window doesn't show, which opens without a tab", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await provide(runtime, () => "example.chat/7").showAsync("example.chat/42");

      await runtime.context.commands[0]?.runAsync({ ...PLUS_ARGUMENTS });

      expect(openedOwners(runtime)).toEqual(["example.chat/7"]);
      expect(runtime.context.opened).toEqual([]);
      expect(runtime.context.logs).toEqual([
        "The terminal opened for the app's new owner example.chat/7, which the window doesn't show, so it has no tab until that owner shows."
      ]);
    });

    it("opens a terminal without an owner from Ctrl+Shift+` and the View menu, whatever the app's new owner", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      provide(runtime, () => "example.chat/42");

      await runtime.context.commands[0]?.runAsync(null);
      await runtime.context.commands[0]?.runAsync({ owner: null });

      expect(openedOwners(runtime)).toEqual([null, null]);
      expect(runtime.context.opened.map(t => t.instance)).toEqual(["opened-1", "opened-2"]);
    });

    it("gives the app's new owner to a terminal from + and Toggle Terminal's first open, asked at each, but none to a shell menu row's", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await vi.waitFor(() => expect(runtime.context.refreshedSettings).toEqual(["terminal.defaultShell"]), { timeout: SpecWait.milliseconds });
      let owner: string | null = "example.chat/42";
      await provide(runtime, () => owner).showAsync("example.chat/42");
      const rows: readonly MenuRowContribution[] = runtime.context.menuGroups.get("terminal.shellList")?.({ tabGroup: "g2" }) ?? [];
      const toggle: CommandContribution | undefined = runtime.context.commands.find(t => t.name === "terminal.toggle");

      await runtime.context.commands[0]?.runAsync({ ...PLUS_ARGUMENTS, tabGroup: "g2" });
      await runRowAsync(runtime, rows[0], { tabGroup: "g2" });
      await runRowAsync(runtime, rows[1], { tabGroup: "g2" });
      await toggle?.runAsync(null);
      owner = null;
      await runtime.context.commands[0]?.runAsync({ ...PLUS_ARGUMENTS, tabGroup: "g2" });

      expect(openedOwners(runtime)).toEqual(["example.chat/42", null, null, "example.chat/42", null]);
      expect(runtime.context.opened.map(t => t.instance)).toEqual(["opened-1", "opened-2", "opened-3", "opened-4", "opened-5"]);
    });

    it("opens a terminal without an owner from + while no app provides owners", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);

      await runtime.context.commands[0]?.runAsync({ ...PLUS_ARGUMENTS });

      expect(openedOwners(runtime)).toEqual([null]);
    });

    it("closes for good the tab of each terminal the runtime closed for its owner, without ending it again, and logs a message it can't read", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.addSession("c42", "bash", "/work", null, false, false, "example.chat/42");
      await createPart().activateAsync(runtime.context);
      const owners: TerminalOwners = provide(runtime, () => null);
      await owners.showAsync("example.chat/42");

      await owners.closeAsync("example.chat/42");
      runtime.context.emit(TerminalNames.closedEvent, { sessionId: String.empty });

      expect([runtime.context.closed, runtime.context.closedForGood]).toEqual([["c42"], ["c42"]]);
      expect(runtime.context.sent(TerminalNames.closeMethod)).toEqual([]);
      expect(runtime.context.logs).toHaveLength(1);
      expect(runtime.context.logs[0]).toMatch(/^A terminal's tab closed by its owner could not be closed: \S/u);
    });

    it("opens a tab for an agent's terminal opened for the owner it shows, none for another owner's, one without an owner or one a run opened without a tab, and logs a message it can't read", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await provide(runtime, () => null).showAsync("example.chat/42");
      runtime.addSession("a42", "bash", "/work", null, true, false, "example.chat/42");

      runtime.context.emit(TerminalNames.openedEvent, new TerminalSummary("a7", "bash", "/work", String.empty, null, true, false, "example.chat/7", true, null, null, TerminalShellKind.Other)
        .toJson());
      runtime.context.emit(TerminalNames.openedEvent, new TerminalSummary("a1", "bash", "/work", String.empty, null, true, false, null, true, null, null, TerminalShellKind.Other)
        .toJson());
      runtime.context.emit(TerminalNames.openedEvent, new TerminalSummary("r42", "bash", "/work", String.empty, null, false, false, "example.chat/42", false, null, null, TerminalShellKind.Other)
        .toJson());
      runtime.context.emit(TerminalNames.openedEvent, { sessionId: 7 });
      runtime.context.emit(TerminalNames.openedEvent, new TerminalSummary("a42", "bash", "/work", String.empty, null, true, false, "example.chat/42", true, null, null, TerminalShellKind.Other)
        .toJson());

      await vi.waitFor(() => expect(runtime.context.opened.map(t => [t.instance, t.title])).toEqual([["a42", "Bash"]]), { timeout: SpecWait.milliseconds });
      expect([TerminalFocus.takeUnasked("a42"), TerminalFocus.takeUnasked("a7"), TerminalFocus.takeUnasked("r42")]).toEqual([true, false, false]);
      expect(runtime.context.logs).toHaveLength(1);
      expect(runtime.context.logs[0]).toMatch(/^An agent's terminal opened for an owner could not get its tab: \S/u);
    });

    it("marks no unasked opening for an agent's terminal whose tab is already open, since its pane is made already", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      await provide(runtime, () => null).showAsync("example.chat/42");
      runtime.addSession("a42", "bash", "/work", null, true, false, "example.chat/42");
      const remove: () => void = TerminalRestartTargets.add("terminal.session", "a42", { canRestart: () => false, restartAsync: async () => undefined });

      try {
        runtime.context.emit(TerminalNames.openedEvent, new TerminalSummary("a42", "bash", "/work", String.empty, null, true, false, "example.chat/42", true, null, null, TerminalShellKind.Other)
          .toJson());
        await vi.waitFor(() => expect(runtime.context.opened.map(t => t.instance)).toEqual(["a42"]), { timeout: SpecWait.milliseconds });
      }
      finally {
        remove();
      }

      expect(TerminalFocus.takeUnasked("a42")).toBe(false);
    });

    it("opens no tab for an agent's terminal whose owner the app stopped showing while its tab waited", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      const owners: TerminalOwners = provide(runtime, () => null);
      await owners.showAsync("example.chat/42");
      const held: HeldListing = holdTabNames(runtime);
      const openTabs: MockInstance<TerminalRuntimeClient["openTabsAsync"]> = vi.spyOn(TerminalRuntimeClient.prototype, "openTabsAsync");

      try {
        runtime.context.emit(TerminalNames.openedEvent, new TerminalSummary("a42", "bash", "/work", String.empty, null, true, false, "example.chat/42", true, null, null, TerminalShellKind.Other)
          .toJson());
        await vi.waitFor(() => expect(held.isAsked()).toBe(true), { timeout: SpecWait.milliseconds });
        await owners.showAsync("example.chat/7");
        held.listing.resolve(null);
        await Promise.all(openTabs.mock.results.map(t => t.value));
        expect(openTabs.mock.calls.map(t => t[0])).toContainEqual(["a42"]);
      }
      finally {
        openTabs.mockRestore();
      }

      expect([runtime.context.opened, runtime.context.logs]).toEqual([[], []]);
    });

    it("refuses an owner that is blank or too long, or that comes with takesNewOwner, and opens nothing", async () => {
      const runtime: FakeRuntime = new FakeRuntime();
      await createPart().activateAsync(runtime.context);
      const runAsync: (commandArguments: JsonValue) => Promise<JsonValue> = t => runtime.context.commands[0]?.runAsync(t) ?? Promise.resolve(null);

      const blank: Promise<JsonValue> = runAsync({ owner: " " });
      await expect(blank).rejects.toBeInstanceOf(ArgumentException);
      await expect(blank).rejects.toThrow("The value must not be blank. (Parameter 'owner')");
      await expect(runAsync({ owner: "o".repeat(257) })).rejects.toThrow(JsonException);
      const twice: Promise<JsonValue> = runAsync({ owner: "example.chat/42", takesNewOwner: true });
      await expect(twice).rejects.toBeInstanceOf(ArgumentException);
      await expect(twice).rejects.toThrow("The value can't come with an owner. (Parameter 'takesNewOwner')");
      await expect(runAsync({ takesNewOwner: "yes" })).rejects.toThrow(JsonException);

      expect(runtime.context.sent(TerminalNames.openMethod)).toEqual([]);
    });
  });

  it("keeps its new-terminal places plain menus another module's groups add to, after its own, each running that module's command", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    const newTerminalAsync: (commandArguments: JsonValue) => Promise<JsonValue> = t => runtime.context.commands[0]?.runAsync(t) ?? Promise.resolve(null);
    const commands: ReadonlyMap<string, (commandArguments: ChatTerminalArguments) => Promise<JsonValue>> = new Map([
      ["chats.newChatTerminal", t => newTerminalAsync({ owner: `chats.chat/${t.chat}`, tabGroup: t.tabGroup })],
      ["chats.newChatShell", t => newTerminalAsync({ owner: `chats.chat/${t.chat}`, shellId: t.shellId, tabGroup: t.tabGroup })]
    ]);
    const owners: TerminalOwners = TerminalOwners.provide(runtime.context, () => null);
    try {
      await owners.showAsync("chats.chat/42");
      for (const group of chatsMenus.groups)
        for (const item of group.items) {
          expect(chatsModule.contributes.commands).toContain(item.command);
          await commands.get(item.command)?.(new ChatTerminalArguments(item.arguments.chat, "g2", "shellId" in item.arguments ? item.arguments.shellId : null));
        }
    }
    finally {
      await owners.removeAsync();
    }

    expect(menus.places.map(t => new MenuPlace(t.name, "shows" in t && Object.isString(t.shows) ? t.shows : "menu")))
      .toEqual([new MenuPlace("terminal.tabRow", "menu"), new MenuPlace("terminal.shellMenu", "menu")]);
    expect(menus.groups.filter(t => t.place.startsWith("terminal.")).map(t => [t.place, t.name])).toEqual([
      ["terminal.tabRow", "terminal.tabRowActions"], ["terminal.shellMenu", "terminal.shellList"]]);
    expect(chatsModule.dependencies).toHaveProperty("terminal");
    expect(chatsMenus.groups.map(t => t.place)).toEqual(["terminal.tabRow", "terminal.shellMenu"]);

    expect(runtime.context.sent(TerminalNames.openMethod).map(t => TerminalOpenParams.fromJson(t)).map(t => new OpenedShell(t.shellId, t.owner)))
      .toEqual([new OpenedShell(null, "chats.chat/42"), new OpenedShell("zsh", "chats.chat/42")]);
    expect(runtime.context.opened.map(t => [t.instance, t.tabGroup])).toEqual([["opened-1", "g2"], ["opened-2", "g2"]]);
  });

  it("asks a runtime that started again for the last run's terminals before the panes attach again, and attaches them after a failed restore", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const part: TerminalWindowPart = createPart();
    await part.activateAsync(runtime.context);
    runtime.saved.push(new TerminalSummary("s1", "bash", "/work", String.empty, null, false, false, null, true, null, null, TerminalShellKind.Other));
    const order: string[] = [];
    const reattach = vi.spyOn(TerminalConnection, "reattachAll")
      .mockImplementation(() => void order.push(`reattach with ${runtime.sessions.map(t => t.sessionId).join(",")}`));

    try {
      expect(await part.reconnectAsync()).toBe(true);
      runtime.context.handlers.set(TerminalNames.restoreMethod, () => Promise.reject(new Error("The runtime is gone.")));
      expect(await part.reconnectAsync()).toBe(true);
    }
    finally {
      reattach.mockRestore();
    }

    expect(order).toEqual(["reattach with s1", "reattach with s1"]);
    expect(runtime.context.sent(TerminalNames.restoreMethod)).toHaveLength(3);
    expect(runtime.context.logs).toEqual(["The terminals the last run left open could not be opened again: The runtime is gone."]);
  });

  it("restarts the terminal of the tab the tab menu opened on, and applies only to a terminal tab or the panel that can restart", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    const restart: CommandContribution | undefined = runtime.context.commands.find(t => t.name === "terminal.restartShell");
    const restarted: string[] = [];
    let canRestart: boolean = true;
    const target = (name: string): ITerminalRestartTarget => ({
      canRestart: (): boolean => canRestart,
      restartAsync: async (): Promise<void> => void restarted.push(name)
    });
    const removals: (() => void)[] = [
      TerminalRestartTargets.add("terminal.session", "s1", target("s1")),
      TerminalRestartTargets.add("terminal.panel", null, target("panel"))
    ];

    try {
      expect([{ tab: "view/terminal.session/s1" }, { tab: "view/terminal.panel" }, { tab: "view/terminal.session/s2" }, { tab: "view/clock.face" }, null]
        .map(t => restart?.isApplicable(t)))
        .toEqual([true, true, false, false, false]);
      expect(await restart?.runAsync({ tab: "view/terminal.session/s1" })).toBeNull();
      await restart?.runAsync({ tab: "view/terminal.panel", tabGroup: "g1" });
      await restart?.runAsync({ tab: "view/terminal.session/s2" });
      canRestart = false;
      expect(restart?.isApplicable({ tab: "view/terminal.session/s1" })).toBe(false);
    }
    finally {
      for (const remove of removals)
        remove();
    }

    expect(restarted).toEqual(["s1", "panel"]);
  });

  it("retitles a terminal's tab renamed here or in another window, and refuses a payload it can't read, which Noldova Desktop logs", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "bash", "/work");
    await createPart().activateAsync(runtime.context);

    await runtime.context.requestAsync(TerminalNames.renameMethod, { sessionId: "s1", name: "Server" });
    runtime.rename(new TerminalName("s1", null));
    await vi.waitFor(() => expect(runtime.context.updates).toHaveLength(2), { timeout: SpecWait.milliseconds });

    expect(runtime.context.updates).toEqual([new UpdatedView("s1", { title: "Server" }), new UpdatedView("s1", { title: "Bash", icon: "attach_money" })]);
    expect(() => runtime.context.emit(TerminalNames.renamedEvent, { sessionId: "s1" })).toThrow(JsonException);
  });

  it("logs a renamed terminal's tab it could not retitle", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    await createPart().activateAsync(runtime.context);
    vi.spyOn(runtime.context, "updateView").mockImplementation(() => {
      throw new Error("The title is blank.");
    });

    runtime.rename(new TerminalName("s1", "Server"));

    await vi.waitFor(() => expect(runtime.context.logs).toEqual(["A renamed terminal's tab could not be retitled: The title is blank."]), { timeout: SpecWait.milliseconds });
  });

  it("renames a terminal whose tab was renamed in place, an empty title taking the name away, and its tab menu adds only Restart", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "bash", "/work");
    await createPart().activateAsync(runtime.context);

    runtime.context.renameTab("terminal.session", "s1", "Server");
    await vi.waitFor(() => expect(runtime.context.updates).toHaveLength(1), { timeout: SpecWait.milliseconds });
    runtime.context.renameTab("terminal.session", "s1", String.empty);
    await vi.waitFor(() => expect(runtime.context.updates).toHaveLength(2), { timeout: SpecWait.milliseconds });

    expect(runtime.context.sent(TerminalNames.renameMethod)).toEqual([{ sessionId: "s1", name: "Server" }, { sessionId: "s1", name: null }]);
    expect(runtime.context.updates).toEqual([new UpdatedView("s1", { title: "Server" }), new UpdatedView("s1", { title: "Bash", icon: "attach_money" })]);
    expect(menus.groups
      .filter(t => t.place === "desktop.tab")
      .map(t => [t.name, t.items?.map(u => ["command" in u ? u.command : null, "label" in u ? u.label : null])]))
      .toEqual([["terminal.tabActions", [["terminal.restartShell", "Restart"]]]]);
  });

  it("logs a terminal it could not rename in place, and the tab keeps its title", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.addSession("s1", "bash", "/work");
    await createPart().activateAsync(runtime.context);
    runtime.context.handlers.set(TerminalNames.renameMethod, async () => {
      throw new Error("The terminal is gone.");
    });

    runtime.context.renameTab("terminal.session", "s1", "Server");

    await vi.waitFor(() => expect(runtime.context.logs).toEqual(["A terminal could not be renamed: The terminal is gone."]), { timeout: SpecWait.milliseconds });
    expect(runtime.context.updates).toEqual([]);
  });

  it("titles the tabs it reopened plain while the runtime couldn't list its terminals once the runtime started again", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const part: TerminalWindowPart = createPart();
    runtime.addSession("s1", "bash", "/work");
    runtime.sessionsFailure = new Error("The runtime is busy.");
    runtime.sessionsFailureFrom = 2;
    await part.activateAsync(runtime.context);
    runtime.sessionsFailure = null;
    const reattach = vi.spyOn(TerminalConnection, "reattachAll").mockImplementation(() => undefined);

    try {
      expect(await part.reconnectAsync()).toBe(true);
    }
    finally {
      reattach.mockRestore();
    }

    expect(runtime.context.opened.map(t => [t.instance, t.title])).toEqual([["s1", "Terminal"]]);
    expect(runtime.context.updates).toEqual([new UpdatedView("s1", { title: "Bash", icon: "attach_money" })]);
  });

  it("goes on after the runtime reconnects, and deactivates without work of its own", async () => {
    const part: TerminalWindowPart = createPart();

    expect(await part.reconnectAsync()).toBe(true);
    await expect(part.deactivateAsync()).resolves.toBeUndefined();
  });

  it("serves an app's launches while it is active, ends them as Detach when the runtime starts again, and refuses them once it deactivates", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const part: TerminalWindowPart = createPart();
    await part.activateAsync(runtime.context);
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(runtime.context, new TerminalLaunch("/work", {}, null, "Sign in"));

    expect(await part.reconnectAsync()).toBe(true);
    expect(await launched.ended).toEqual(new TerminalEnd("Detach", null));
    expect(runtime.context.opened.map(t => [t.instance, t.title])).toContainEqual(["launched-1", "Sign in"]);
    await part.deactivateAsync();
    await expect(TerminalLauncher.openAsync(runtime.context, new TerminalLaunch("/work"))).rejects.toThrow(LaunchPartInactiveException);
  });

  it("ends an app's launches as Detach when it deactivates, so a module turned off in a running window leaves no launch waiting", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const part: TerminalWindowPart = createPart();
    await part.activateAsync(runtime.context);
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(runtime.context, new TerminalLaunch("/work", {}, null, "Sign in"));

    await part.deactivateAsync();

    expect(await launched.ended).toEqual(new TerminalEnd("Detach", null));
  });

  it("ends a launch and an attach to the same terminal as Detach when it deactivates, each handle on its own", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const part: TerminalWindowPart = createPart();
    await part.activateAsync(runtime.context);
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(runtime.context, new TerminalLaunch("/work", {}, null, null, null, false, null, [], true));
    const attached: LaunchedTerminal = await TerminalLauncher.attachAsync(runtime.context, launched.sessionId);

    await part.deactivateAsync();

    expect(await Promise.all([launched.ended, attached.ended])).toEqual([new TerminalEnd("Detach", null), new TerminalEnd("Detach", null)]);
  });

  it("tells an app's listeners they were detached when the runtime starts again and when it deactivates, so none waits on events that won't come", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const part: TerminalWindowPart = createPart();
    await part.activateAsync(runtime.context);
    const detached: string[] = [];
    TerminalListener.listen("s1", { onDetached: () => void detached.push("reconnect") });

    expect(await part.reconnectAsync()).toBe(true);
    TerminalListener.listen("s1", { onDetached: () => void detached.push("deactivate") });
    await part.deactivateAsync();

    expect(detached).toEqual(["reconnect", "deactivate"]);
  });

  it("logs a listener that throws when detached, and still tells the others, ends the runs and attaches its own tabs again", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const part: TerminalWindowPart = createPart();
    await part.activateAsync(runtime.context);
    const told: string[] = [];
    const failure: Error = new Error("The listener broke.");
    const listen = (): void => {
      TerminalListener.listen("s1", {
        onDetached: () => {
          throw failure;
        }
      });
      TerminalListener.listen("s1", { onDetached: () => void told.push("told") });
    };
    const reattach = vi.spyOn(TerminalConnection, "reattachAll").mockImplementation(() => void told.push("reattached"));
    try {
      listen();
      expect(await part.reconnectAsync()).toBe(true);
      listen();
      await part.deactivateAsync();
    }
    finally {
      reattach.mockRestore();
    }

    expect(told).toEqual(["told", "reattached", "told"]);
    expect(runtime.context.logs.filter(t => t === Resources.formatDetachedFailed(failure))).toHaveLength(2);
  });
});
