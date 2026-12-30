/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { signal, type WritableSignal } from "@angular/core";
import type { JsonValue } from "@noldova/context.json";
import { EndedBy, TerminalCommandEnded, TerminalExited, TerminalFolderChanged, TerminalLaunchParams, TerminalNames, TerminalReference, TerminalRunOutcome, TerminalShell, TerminalShellKind } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi } from "vitest";

import { LaunchArgumentRefusedException } from "../../../src/app/exceptions/launch-argument-refused.exception.ts";
import { LaunchFolderMissingException } from "../../../src/app/exceptions/launch-folder-missing.exception.ts";
import { LaunchPartInactiveException } from "../../../src/app/exceptions/launch-part-inactive.exception.ts";
import { LaunchRowsRefusedException } from "../../../src/app/exceptions/launch-rows-refused.exception.ts";
import { LaunchRowsWithoutTabException } from "../../../src/app/exceptions/launch-rows-without-tab.exception.ts";
import { LaunchTitleRefusedException } from "../../../src/app/exceptions/launch-title-refused.exception.ts";
import { TerminalEndedException } from "../../../src/app/exceptions/terminal-ended.exception.ts";
import { TerminalFolderNotFollowedException } from "../../../src/app/exceptions/terminal-folder-not-followed.exception.ts";
import { TerminalFolderRefusedException } from "../../../src/app/exceptions/terminal-folder-refused.exception.ts";
import { TerminalWithoutTabException } from "../../../src/app/exceptions/terminal-without-tab.exception.ts";
import { TerminalLaunchRefusedException } from "../../../src/app/exceptions/terminal-launch-refused.exception.ts";
import { TerminalRunNotTypedException } from "../../../src/app/exceptions/terminal-run-not-typed.exception.ts";
import { TerminalPaneComponent } from "../../../src/app/components/terminal-pane/terminal-pane.component.ts";
import { LaunchedTerminal } from "../../../src/app/models/launched-terminal.ts";
import { TerminalEnd } from "../../../src/app/models/terminal-end.ts";
import { TerminalLaunch } from "../../../src/app/models/terminal-launch.ts";
import { TerminalDockGrowths } from "../../../src/app/services/terminal-dock-growths.ts";
import { TerminalFocus } from "../../../src/app/services/terminal-focus.ts";
import { TerminalLaunchEnds } from "../../../src/app/services/terminal-launch-ends.ts";
import { TerminalLauncher } from "../../../src/app/services/terminal-launcher.ts";
import { TerminalPart } from "../../../src/app/services/terminal-part.ts";
import { TerminalShownTabs } from "../../../src/app/services/terminal-shown-tabs.ts";
import { TerminalStartFolder } from "../../../src/app/services/terminal-start-folder.ts";
import { Resources } from "../../../src/resources.ts";
import { FakeRuntime } from "../../fixtures/fake-runtime.fixture.ts";
import { HeldAnswer } from "../../fixtures/held-answer.fixture.ts";
import { PaneHost } from "../../fixtures/pane-host.fixture.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";
import { OpenedTab } from "../../fixtures/terminal-part-context.fixture.ts";

async function rejectionAsync<T extends Error>(promise: Promise<unknown>, type: abstract new (...args: never[]) => T): Promise<T> {
  const caught: unknown = await promise.then(() => undefined, (error: unknown) => error);
  if (!(caught instanceof type))
    throw new Error(`Expected a ${type.name}, not ${String(caught)}.`);
  return caught;
}

const UNKNOWN_SHELL_KIND: TerminalShellKind = JSON.parse("\"Tcsh\"");

class RefusalCase {
  public readonly what: string;
  public readonly type: abstract new (...args: never[]) => TerminalLaunchRefusedException;
  public readonly launch: TerminalLaunch;
  public readonly parameter: string;
  public readonly message: string;

  public constructor(what: string, type: abstract new (...args: never[]) => TerminalLaunchRefusedException, launch: TerminalLaunch, parameter: string, message: string) {
    this.what = what;
    this.type = type;
    this.launch = launch;
    this.parameter = parameter;
    this.message = message;
  }
}

describe("TerminalLauncher", () => {
  let app: FakeRuntime;
  let part: FakeRuntime;
  let stopServing: () => void;

  beforeEach(() => {
    app = new FakeRuntime();
    part = new FakeRuntime();
    stopServing = TerminalPart.serve(part.context);
  });

  afterEach(() => {
    TerminalLaunchEnds.detachAll();
    stopServing();
  });

  it("launches through the app's context with its variables and notice, and opens the titled tab through the terminal part's own", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context,
      new TerminalLaunch("/work", { API_URL: "https://example.com", TOKEN: "secret-value" }, "Run login to sign in.", "Sign in"));

    expect(launched.sessionId).toBe("launched-1");
    expect(app.context.sent(TerminalNames.launchMethod)).toEqual([{ shellId: null, folder: "/work", size: { cols: 80, rows: 24 },
      storedLimit: 104_857_600, environment: { API_URL: "https://example.com", TOKEN: "secret-value" }, notice: "Run login to sign in.", command: null, opensTab: true }]);
    expect(part.context.opened).toEqual([new OpenedTab("terminal.session", "launched-1", "Sign in", { icon: Resources.panelIcon })]);
    expect(app.context.opened).toEqual([]);
    expect([...app.context.logs, ...part.context.logs].join("\n")).not.toContain("secret-value");
  });

  it("opens a launch's tab without showing its dock when the launch says so, and shows the dock when it says nothing", async () => {
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, "Quiet", null, true, null, [], false, false));
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, "Shown"));

    expect(part.context.opened).toEqual([new OpenedTab("terminal.session", "launched-1", "Quiet", { icon: Resources.panelIcon, revealDock: false }),
      new OpenedTab("terminal.session", "launched-2", "Shown", { icon: Resources.panelIcon })]);
  });

  it("opens a launch's tab without taking the focus when the launch says so, and takes it when it says nothing", async () => {
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, "Quiet", null, true, null, [], false, true, false));
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, "Asked"));

    expect([TerminalFocus.takeUnasked("launched-1"), TerminalFocus.takeUnasked("launched-2"), part.context.opened.length]).toEqual([true, false, 2]);
  });

  it("moves the focus into a tab launched without the focus behind a collapsed dock once it is shown with the focus, before its pane is made", async () => {
    const elsewhere: HTMLButtonElement = document.body.appendChild(document.createElement("button"));
    onTestFinished(() => elsewhere.remove());
    elsewhere.focus();
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context,
      new TerminalLaunch("/work", {}, null, "Quiet", null, true, null, [], false, false, false));

    await launched.showAsync({ focus: true });
    const host: PaneHost<TerminalPaneComponent> = new PaneHost(TerminalPaneComponent, true, { sessionId: "launched-1" });
    await host.startAsync();
    await host.settleAsync();

    expect(document.activeElement).toBe(host.textarea);
  });

  it("brings a launched terminal's tab to the front through the terminal part, expanding its dock unless asked not to, and moves the focus into it only when asked", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, "Shell"));
    const focused: string[] = [];
    const removeTarget: () => void = TerminalFocus.add({ contains: () => false, isFor: t => t === "launched-1", showAsync: async () => true,
      focusWhenShown: () => void focused.push("launched-1"), hideDock: () => undefined });
    onTestFinished(removeTarget);
    part.context.opened.length = 0;

    await launched.showAsync();
    await launched.showAsync({ revealDock: false });
    await launched.showAsync({ focus: true, revealDock: true });

    expect(part.context.opened).toEqual([new OpenedTab("terminal.session", "launched-1", "Shell", { icon: Resources.panelIcon }),
      new OpenedTab("terminal.session", "launched-1", "Shell", { icon: Resources.panelIcon, revealDock: false }),
      new OpenedTab("terminal.session", "launched-1", "Shell", { icon: Resources.panelIcon })]);
    expect([focused, app.context.opened]).toEqual([["launched-1"], []]);
  });

  it("keeps the focus where it is when it shows a tab whose terminal hasn't drawn yet, unless asked to move it", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));

    await launched.showAsync();
    const isUnasked: boolean = TerminalFocus.takeUnasked("launched-1");
    await launched.showAsync({ focus: true });

    expect([isUnasked, TerminalFocus.takeUnasked("launched-1")]).toEqual([true, false]);
  });

  it("leaves a collapsed dock collapsed when it shows a launched terminal's tab with revealDock false, keeping the focus where it is, and expands it otherwise", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    const elsewhere: HTMLButtonElement = document.body.appendChild(document.createElement("button"));
    onTestFinished(() => elsewhere.remove());
    elsewhere.focus();
    part.context.collapsedDocks.add("terminal.session/launched-1");

    await launched.showAsync({ revealDock: false });
    const isCollapsed: boolean = part.context.collapsedDocks.has("terminal.session/launched-1");
    const focusAfterQuietShow: Element | null = document.activeElement;
    await launched.showAsync();

    expect([isCollapsed, focusAfterQuietShow === elsewhere, part.context.collapsedDocks.has("terminal.session/launched-1")]).toEqual([true, true, false]);
  });

  it.each([["inside", true], ["outside", false]])("hides the dock of a launched terminal's tab with the focus %s the terminal, leaving the focus to Noldova Desktop", async (_where, isInside) => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    const terminal: HTMLTextAreaElement = document.body.appendChild(document.createElement("textarea"));
    const elsewhere: HTMLButtonElement = document.body.appendChild(document.createElement("button"));
    const removeTarget: () => void = TerminalFocus.add({ contains: t => terminal.contains(t), isFor: t => t === "launched-1", showAsync: async () => true,
      focusWhenShown: () => terminal.focus(), hideDock: () => undefined });
    onTestFinished(() => {
      removeTarget();
      terminal.remove();
      elsewhere.remove();
    });
    const focused: HTMLElement = isInside ? terminal : elsewhere;
    focused.focus();

    launched.hideDock();

    expect([part.context.hiddenDocks, document.activeElement === focused]).toEqual([["terminal.session/launched-1"], true]);
  });

  it("hides the dock that holds a launched terminal's tab through the terminal part, and nothing once the terminal ended", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));

    launched.hideDock();
    app.exitSession("launched-1", 0, EndedBy.Exit);
    await launched.ended;
    launched.hideDock();

    expect([part.context.hiddenDocks, app.context.hiddenDocks]).toEqual([["terminal.session/launched-1"], []]);
  });

  it("tells whether a launched terminal's tab is in view, following its page as it shows and hides, and not once the terminal ended", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    const page: WritableSignal<boolean> = signal<boolean>(true);
    const seen: boolean[] = [launched.isShown()];

    const removePage: () => void = TerminalShownTabs.add("launched-1", page);
    seen.push(launched.isShown());
    page.set(false);
    seen.push(launched.isShown());
    page.set(true);
    seen.push(launched.isShown());
    removePage();
    seen.push(launched.isShown());
    TerminalShownTabs.add("launched-1", page);
    app.exitSession("launched-1", 0, EndedBy.Exit);
    await launched.ended;
    seen.push(launched.isShown());

    expect(seen).toEqual([false, true, false, true, false, false]);
  });

  it("refuses to show the tab of a terminal that ended, one launched without a tab, and any while the terminal part isn't active, and hides no dock for one without a tab", async () => {
    const tabless: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    part.context.opened.length = 0;

    await expect(tabless.showAsync()).rejects.toThrow(new TerminalWithoutTabException("launched-1"));
    tabless.hideDock();
    stopServing();
    await expect(launched.showAsync()).rejects.toBeInstanceOf(LaunchPartInactiveException);
    stopServing = TerminalPart.serve(part.context);
    app.exitSession("launched-2", 0, EndedBy.Exit);
    await launched.ended;
    await expect(launched.showAsync({ focus: true })).rejects.toThrow(new TerminalEndedException("launched-2"));

    expect([tabless.isShown(), part.context.opened, part.context.hiddenDocks]).toEqual([false, [], []]);
  });

  it("gives a terminal it attaches to the same tab members, with none for one launched without a tab", async () => {
    app.addSession("tabbed-1", "bash", "/work", null, false, false, null, true);
    const attached: LaunchedTerminal = await TerminalLauncher.attachAsync(app.context, "tabbed-1");
    part.context.opened.length = 0;

    await attached.showAsync({ revealDock: false });
    attached.hideDock();

    expect([part.context.opened.map(t => [t.instance, t.options]), part.context.hiddenDocks])
      .toEqual([[["tabbed-1", { icon: Resources.panelIcon, revealDock: false }]],
        ["terminal.session/tabbed-1"]]);
  });

  it("opens no tab when the terminal part stops while the runtime launches, and still gives the launched terminal", async () => {
    const launchAsync: ((parameters: JsonValue) => Promise<JsonValue>) | undefined = app.context.handlers.get(TerminalNames.launchMethod);
    const answer: HeldAnswer = new HeldAnswer();
    app.context.handlers.set(TerminalNames.launchMethod, async t => {
      await answer.promise;
      return launchAsync?.(t) ?? null;
    });

    const opening: Promise<LaunchedTerminal> = TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    await vi.waitFor(() => expect(app.context.sent(TerminalNames.launchMethod).length).toBe(1), { timeout: SpecWait.milliseconds });
    stopServing();
    answer.resolve(null);
    const launched: LaunchedTerminal = await opening;

    expect(launched.sessionId).toBe("launched-1");
    expect(part.context.opened).toEqual([]);
  });

  it("opens no tab for a launch that asks for none, and closes that terminal through the runtime alone", async () => {
    app.context.handlers.set(TerminalNames.closeMethod, async t => {
      app.exitSession(TerminalReference.fromJson(t).sessionId, null, EndedBy.Close);
      return null;
    });
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context,
      new TerminalLaunch("/work", {}, null, "Sign in", "agent login", false));

    const sent: readonly JsonValue[] = app.context.sent(TerminalNames.launchMethod);
    await launched.closeAsync();

    expect([launched.sessionId, sent.map(t => TerminalLaunchParams.fromJson(t).opensTab), part.context.opened, app.context.opened])
      .toEqual(["launched-1", [false], [], []]);
    expect(part.context.closed).toEqual([]);
    expect(app.context.sent(TerminalNames.closeMethod)).toEqual([{ sessionId: "launched-1" }]);
    expect(await launched.ended).toEqual(new TerminalEnd("Close", null));
  });

  it("writes text to its terminal through the runtime with no owners provided, pressing Enter after it only when asked", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));

    await launched.writeAsync("git status", { enter: true });
    await launched.writeAsync("draft");
    await launched.writeAsync("more", {});

    expect(app.context.sent(TerminalNames.writeMethod)).toEqual([{ sessionId: "launched-1", text: "git status", enter: true },
      { sessionId: "launched-1", text: "draft", enter: false }, { sessionId: "launched-1", text: "more", enter: false }]);
  });

  it("refuses to write once its terminal ended, or when the runtime no longer has it, and passes on any other failure", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));
    app.context.handlers.set(TerminalNames.writeMethod, () => Promise.reject(FakeRuntime.gone("Terminal launched-1 was not found.")));
    await expect(launched.writeAsync("ls", { enter: true })).rejects.toThrow(new TerminalEndedException("launched-1"));
    const failure: Error = FakeRuntime.refusal("The runtime failed.");
    app.context.handlers.set(TerminalNames.writeMethod, () => Promise.reject(failure));
    await expect(launched.writeAsync("ls")).rejects.toBe(failure);
    app.exitSession("launched-1", 0, EndedBy.Exit);
    await launched.ended;
    const sent: number = app.context.sent(TerminalNames.writeMethod).length;

    await expect(launched.writeAsync("ls")).rejects.toBeInstanceOf(TerminalEndedException);
    expect(app.context.sent(TerminalNames.writeMethod).length).toBe(sent);
  });

  it("tells its shell's kind, and moves its shell to a folder through the runtime, names with spaces, quotes and other scripts as given, resolving with the folder the shell reports", async () => {
    const folders: readonly string[] = ["/work/my app", "/work/it's \"here \"", "/tmp/日本 語/Документы"];
    const bash: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));
    app.addSession("zsh-1", "zsh", "/work", null, false, false, null, false);
    const zsh: LaunchedTerminal = await TerminalLauncher.attachAsync(app.context, "zsh-1");

    const reported: readonly string[] = [...await Promise.all(folders.map(t => bash.changeFolderAsync(t))), await zsh.changeFolderAsync("/tmp/a'b")];

    expect([bash.shellKind, zsh.shellKind, reported]).toEqual(["Bash", "Zsh", [...folders, "/tmp/a'b"]]);
    expect(app.context.sent(TerminalNames.changeFolderMethod)).toEqual([...folders.map(folder => ({ sessionId: "launched-1", folder })),
      { sessionId: "zsh-1", folder: "/tmp/a'b" }]);
  });

  it("moves a PowerShell's and a Command Prompt's shell to a folder, and refuses up front for a shell whose folder Terminal can't follow, sending nothing", async () => {
    app.shells.push(new TerminalShell("powershell", "Windows PowerShell", TerminalShellKind.PowerShell, false),
      new TerminalShell("cmd", "Command Prompt", TerminalShellKind.CommandPrompt, false), new TerminalShell("fish", "fish", TerminalShellKind.Fish, false),
      new TerminalShell("ubuntu", "Ubuntu", TerminalShellKind.Wsl, false));
    const shells: readonly (readonly [string, string])[] = [["ps-1", "powershell"], ["cmd-1", "cmd"], ["fish-1", "fish"], ["wsl-1", "ubuntu"], ["other-1", "nu"]];
    for (const [sessionId, shellId] of shells)
      app.addSession(sessionId, shellId, "C:\\work", null, false, false, null, false);
    const [powerShell, commandPrompt, ...unfollowed] = await Promise.all(["ps-1", "cmd-1", "fish-1", "wsl-1", "other-1"].map(t => TerminalLauncher.attachAsync(app.context, t)));

    expect(await powerShell?.changeFolderAsync("C:\\it's ‘here’")).toBe("C:\\it's ‘here’");
    expect(await commandPrompt?.changeFolderAsync("C:\\work")).toBe("C:\\work");
    for (const terminal of unfollowed)
      await expect(terminal.changeFolderAsync("C:\\work")).rejects.toThrow(new TerminalFolderNotFollowedException(terminal.sessionId, terminal.shellKind));
    expect(unfollowed.map(t => t.shellKind)).toEqual(["Fish", "Wsl", "Other"]);
    expect(app.context.sent(TerminalNames.changeFolderMethod)).toEqual([{ sessionId: "ps-1", folder: "C:\\it's ‘here’" },
      { sessionId: "cmd-1", folder: "C:\\work" }]);
  });

  it("refuses a folder the shell didn't move to, a shell the runtime says reports no folder, a terminal that isn't free, an ended terminal, and a relative folder, and passes on any other failure", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));
    app.missingFolders.add("/gone");
    await expect(launched.changeFolderAsync("/gone")).rejects.toThrow(new TerminalFolderRefusedException("launched-1", "/gone"));
    await expect(launched.changeFolderAsync("work")).rejects.toMatchObject({ name: "ArgumentException", parameterName: "folder" });
    app.context.handlers.set(TerminalNames.changeFolderMethod, async () => new TerminalFolderChanged(null, false).toJson());
    await expect(launched.changeFolderAsync("/work")).rejects.toThrow(new TerminalFolderNotFollowedException("launched-1", "Bash"));
    for (const reason of [TerminalRunOutcome.Busy, TerminalRunOutcome.Input]) {
      app.context.handlers.set(TerminalNames.changeFolderMethod, async () => new TerminalFolderChanged(null, true, reason).toJson());
      await expect(launched.changeFolderAsync("/work")).rejects.toThrow(new TerminalRunNotTypedException("launched-1", reason));
    }
    app.context.handlers.set(TerminalNames.changeFolderMethod, () => Promise.reject(FakeRuntime.gone("Terminal launched-1 was not found.")));
    await expect(launched.changeFolderAsync("/work")).rejects.toThrow(new TerminalEndedException("launched-1"));
    const failure: Error = FakeRuntime.refusal("The runtime failed.");
    app.context.handlers.set(TerminalNames.changeFolderMethod, () => Promise.reject(failure));
    await expect(launched.changeFolderAsync("/work")).rejects.toBe(failure);
    app.exitSession("launched-1", 0, EndedBy.Exit);
    await launched.ended;
    const sent: number = app.context.sent(TerminalNames.changeFolderMethod).length;

    await expect(launched.changeFolderAsync("/work")).rejects.toBeInstanceOf(TerminalEndedException);
    expect(app.context.sent(TerminalNames.changeFolderMethod).length).toBe(sent);
  });

  it("takes a launch a runtime answers without a shell kind as another kind's, whose folder it can't follow, and a terminal made without the runtime as following none", async () => {
    app.context.handlers.set(TerminalNames.launchMethod, async () => ({ sessionId: "old-1", missingFolder: null }));
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));
    const made: LaunchedTerminal = new LaunchedTerminal("made-1", new Promise<TerminalEnd>(() => undefined), undefined, undefined, undefined, TerminalShellKind.Bash);

    expect([launched.shellKind, new LaunchedTerminal("plain-1", new Promise<TerminalEnd>(() => undefined)).shellKind]).toEqual(["Other", "Other"]);
    await expect(launched.changeFolderAsync("/work")).rejects.toBeInstanceOf(TerminalFolderNotFollowedException);
    await expect(made.changeFolderAsync("/work")).rejects.toThrow(new TerminalFolderNotFollowedException("made-1", "Bash"));
    expect(app.context.sent(TerminalNames.changeFolderMethod)).toEqual([]);
  });

  it("launches in the app's start folder, with no variables or notice, titled with its shell, when the launch gives none", async () => {
    const unregister: () => void = TerminalStartFolder.provide(app.context, () => "/work/project");
    part.addSession("launched-1", "bash", "/work/project");
    try {
      await TerminalLauncher.openAsync(app.context, new TerminalLaunch(null));
    }
    finally {
      unregister();
    }

    expect(app.context.sent(TerminalNames.launchMethod)).toEqual([{ shellId: null, folder: "/work/project", size: { cols: 80, rows: 24 },
      storedLimit: 104_857_600, environment: {}, notice: null, command: null, opensTab: true }]);
    expect(part.context.opened.map(t => t.title)).toEqual(["Bash"]);
  });

  it("resolves ended once, with the shell's exit and its code, and ignores other terminals' ends and payloads it can't read", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));

    app.exitSession("other", 1);
    app.context.emit(TerminalNames.exitedEvent, { sessionId: "launched-1" });
    app.exitSession("launched-1", 3);
    app.exitSession("launched-1", null, EndedBy.Close);
    TerminalLaunchEnds.detachAll();

    expect(await launched.ended).toEqual(new TerminalEnd("Exit", 3));
    expect(app.context.listenerCount(TerminalNames.exitedEvent)).toBe(0);
  });

  it("asks its tab's dock for the launch's minimum rows, and releases the growth when its terminal ends or closes", async () => {
    app.context.handlers.set(TerminalNames.closeMethod, async t => {
      app.exitSession(TerminalReference.fromJson(t).sessionId, null, EndedBy.Close);
      return null;
    });
    const events: string[] = [];
    const exited: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, true, 16));
    const closed: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, true, 30));
    const plain: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    for (const launched of [exited, closed, plain])
      TerminalDockGrowths.grow(launched.sessionId, rows => {
        events.push(`${launched.sessionId} grown ${rows}`);
        return () => events.push(`${launched.sessionId} released`);
      });
    const grown: readonly string[] = [...events];

    app.exitSession(exited.sessionId, 0, EndedBy.Exit);
    await exited.ended;
    await closed.closeAsync();
    await closed.ended;

    expect(grown).toEqual(["launched-1 grown 16", "launched-2 grown 30"]);
    expect(events.slice(grown.length)).toEqual(["launched-1 released", "launched-2 released"]);
  });

  it("resolves ended as Close when its terminal closes, and as Detach when the runtime starts again", async () => {
    const closed: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    const detached: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));

    app.exitSession(closed.sessionId, null, EndedBy.Close);
    TerminalLaunchEnds.detachAll();

    expect(await closed.ended).toEqual(new TerminalEnd("Close", null));
    expect(await detached.ended).toEqual(new TerminalEnd("Detach", null));
    expect(app.context.listenerCount(TerminalNames.exitedEvent)).toBe(0);
  });

  it("hears an end that comes before the runtime's answer", async () => {
    app.holdOpens();
    const launching: Promise<LaunchedTerminal> = TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    await expect.poll(() => app.context.sent(TerminalNames.launchMethod).length, { timeout: SpecWait.milliseconds }).toBe(1);

    app.exitSession("launched-1", 0);
    app.releaseOpens();

    expect(await (await launching).ended).toEqual(new TerminalEnd("Exit", 0));
    expect(app.context.listenerCount(TerminalNames.exitedEvent)).toBe(0);
  });

  it("resolves firstPrompt at its shell's first prompt, not before and not at another terminal's, and tells that its shell marks prompts", async () => {
    app.marksPrompts = true;
    app.addSession("other-1", "bash", "/work");
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));
    let isPrompted: boolean = false;
    void launched.firstPrompt.then(() => {
      isPrompted = true;
    });

    app.startPrompt("other-1");
    await Promise.resolve();
    expect([launched.marksPrompts, isPrompted]).toEqual([true, false]);
    app.startPrompt(launched.sessionId);

    await expect(launched.firstPrompt).resolves.toBeUndefined();
    expect(app.context.listenerCount(TerminalNames.promptStartedEvent)).toBe(0);
  });

  it("hears a first prompt that comes before the runtime's answer", async () => {
    app.marksPrompts = true;
    app.promptsBeforeLaunchAnswer = true;

    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));

    await expect(launched.firstPrompt).resolves.toBeUndefined();
    expect(app.context.listenerCount(TerminalNames.promptStartedEvent)).toBe(0);
  });

  it("rejects firstPrompt with TerminalEndedException when its shell ends before a prompt, whether or not the shell marks prompts", async () => {
    app.marksPrompts = true;
    const marking: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));
    app.marksPrompts = false;
    const plain: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));
    expect([marking.marksPrompts, plain.marksPrompts, app.context.listenerCount(TerminalNames.promptStartedEvent)]).toEqual([true, false, 1]);

    app.exitSession(marking.sessionId, 1);
    app.exitSession(plain.sessionId, 1);

    expect([(await rejectionAsync(marking.firstPrompt, TerminalEndedException)).sessionId, (await rejectionAsync(plain.firstPrompt, TerminalEndedException)).sessionId])
      .toEqual([marking.sessionId, plain.sessionId]);
    expect(app.context.listenerCount(TerminalNames.promptStartedEvent)).toBe(0);
  });

  it("logs a prompt's start it can't read, and keeps waiting for its terminal's own", async () => {
    app.marksPrompts = true;
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));

    app.context.emit(TerminalNames.promptStartedEvent, { sessionId: 5 });
    app.startPrompt(launched.sessionId);

    await expect(launched.firstPrompt).resolves.toBeUndefined();
    expect(app.context.logs).toEqual([expect.stringMatching(/^The window dropped a terminal\.promptStarted event it could not read: \$/u)]);
  });

  it("hears an attached terminal's first prompt that comes while the runtime lists it", async () => {
    app.marksPrompts = true;
    app.addSession("kept-1", "bash", "/work", null, false, false, null, false);
    const listing: HeldAnswer = app.holdListings();
    const attaching: Promise<LaunchedTerminal> = TerminalLauncher.attachAsync(app.context, "kept-1");
    await vi.waitFor(() => expect(app.context.sent(TerminalNames.sessionsMethod).length).toBe(1), { timeout: SpecWait.milliseconds });
    app.startPrompt("other-1");
    app.startPrompt("kept-1");
    listing.resolve(null);

    await expect((await attaching).firstPrompt).resolves.toBeUndefined();
    expect(app.context.listenerCount(TerminalNames.promptStartedEvent)).toBe(0);
  });

  it("resolves an attached terminal's firstPrompt at once when its shell has shown a prompt, and at its first prompt otherwise", async () => {
    app.marksPrompts = true;
    app.addSession("waiting-1", "bash", "/work", null, false, false, null, false);
    app.prompted.add("shown-1");
    app.addSession("shown-1", "bash", "/work", null, false, false, null, false);
    app.marksPrompts = false;
    app.addSession("plain-1", "bash", "/work", null, false, false, null, false);

    const [waiting, shown, plain] = await Promise.all([TerminalLauncher.attachAsync(app.context, "waiting-1"), TerminalLauncher.attachAsync(app.context, "shown-1"),
      TerminalLauncher.attachAsync(app.context, "plain-1")]);
    await expect(shown.firstPrompt).resolves.toBeUndefined();
    app.startPrompt("waiting-1");

    await expect(waiting.firstPrompt).resolves.toBeUndefined();
    expect([waiting.marksPrompts, shown.marksPrompts, plain.marksPrompts, app.context.listenerCount(TerminalNames.promptStartedEvent)])
      .toEqual([true, true, false, 0]);
  });

  it("resolves commandEnded once with the launch's command's exit code while its terminal stays open, and ignores other terminals' ends, later ones and payloads it can't read", async () => {
    const passed: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, "Sign in", "tool auth login"));
    const failed: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, "npm test"));
    let isEnded: boolean = false;
    void Promise.race([passed.ended, failed.ended]).then(() => {
      isEnded = true;
    });

    app.context.emit(TerminalNames.launchCommandEndedEvent, new TerminalCommandEnded("other", 7).toJson());
    app.context.emit(TerminalNames.launchCommandEndedEvent, { sessionId: "launched-1" });
    app.context.emit(TerminalNames.launchCommandEndedEvent, new TerminalCommandEnded("launched-1", 0).toJson());
    app.context.emit(TerminalNames.launchCommandEndedEvent, new TerminalCommandEnded("launched-1", 2).toJson());
    app.context.emit(TerminalNames.launchCommandEndedEvent, new TerminalCommandEnded("launched-2", 1).toJson());

    expect([await passed.commandEnded, await failed.commandEnded, isEnded]).toEqual([0, 1, false]);
    expect(app.context.listenerCount(TerminalNames.launchCommandEndedEvent)).toBe(0);
  });

  it("logs an end and a command's end it can't read, and keeps waiting for its terminal's own", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, "npm test"));

    app.context.emit(TerminalNames.exitedEvent, { sessionId: 5 });
    app.context.emit(TerminalNames.launchCommandEndedEvent, { sessionId: 5 });
    app.exitSession(launched.sessionId, 0);

    expect([await launched.commandEnded, await launched.ended]).toEqual([null, new TerminalEnd("Exit", 0)]);
    expect(app.context.logs).toEqual([
      expect.stringMatching(/^The window dropped a terminal\.exited event it could not read: \$/u),
      expect.stringMatching(/^The window dropped a terminal\.launchCommandEnded event it could not read: \$/u)
    ]);
  });

  it("passes on a failure to read an end, a command's end or a prompt's start that isn't the payload's, and logs none", async () => {
    app.marksPrompts = true;
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, "npm test"));
    const failure: Error = new Error("The reader broke.");
    const exited: MockInstance<typeof TerminalExited.fromJson> = vi.spyOn(TerminalExited, "fromJson").mockImplementation(() => {
      throw failure;
    });
    const commandEnded: MockInstance<typeof TerminalCommandEnded.fromJson> = vi.spyOn(TerminalCommandEnded, "fromJson").mockImplementation(() => {
      throw failure;
    });
    const prompted: MockInstance<typeof TerminalReference.fromJson> = vi.spyOn(TerminalReference, "fromJson").mockImplementation(() => {
      throw failure;
    });
    try {
      expect(() => app.context.emit(TerminalNames.exitedEvent, {})).toThrow(failure);
      expect(() => app.context.emit(TerminalNames.launchCommandEndedEvent, {})).toThrow(failure);
      expect(() => app.context.emit(TerminalNames.promptStartedEvent, {})).toThrow(failure);
    }
    finally {
      exited.mockRestore();
      commandEnded.mockRestore();
      prompted.mockRestore();
    }

    expect(app.context.logs).toEqual([]);
  });

  it("resolves commandEnded without a code when the runtime can't tell it, its terminal closes or the runtime starts again first, or the launch has no command", async () => {
    const untold: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, "winget install Tool"));
    const closed: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, "npm test"));
    const detached: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, "npm test"));
    const plain: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    const plainCode: number | null = await plain.commandEnded;

    app.context.emit(TerminalNames.launchCommandEndedEvent, new TerminalCommandEnded(untold.sessionId, null).toJson());
    app.exitSession(closed.sessionId, null, EndedBy.Close);
    TerminalLaunchEnds.detachAll();

    expect([await untold.commandEnded, await closed.commandEnded, await detached.commandEnded, plainCode]).toEqual([null, null, null, null]);
    expect(app.context.listenerCount(TerminalNames.launchCommandEndedEvent)).toBe(0);
    expect(await new LaunchedTerminal("session-1", Promise.resolve(new TerminalEnd("Exit", 0))).commandEnded).toBeNull();
  });

  it("hears a command's end that comes before the runtime's answer", async () => {
    app.holdOpens();
    const launching: Promise<LaunchedTerminal> = TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, "npm test"));
    await expect.poll(() => app.context.sent(TerminalNames.launchMethod).length, { timeout: SpecWait.milliseconds }).toBe(1);

    app.context.emit(TerminalNames.launchCommandEndedEvent, new TerminalCommandEnded("launched-1", 1).toJson());
    app.exitSession("launched-1", 0);
    app.releaseOpens();

    expect(await (await launching).commandEnded).toBe(1);
  });

  it("passes the launch's command to the runtime, which types it once the shell is ready", async () => {
    await TerminalLauncher.openAsync(app.context,
      new TerminalLaunch("/work", {}, null, "Install the tool", "curl -fsSL https://example.com/install.sh | bash"));

    expect(app.context.sent(TerminalNames.launchMethod)).toEqual([{ shellId: null, folder: "/work", size: { cols: 80, rows: 24 },
      storedLimit: 104_857_600, environment: {}, notice: null, command: "curl -fsSL https://example.com/install.sh | bash", opensTab: true }]);
    expect(part.context.opened.map(t => t.title)).toEqual(["Install the tool"]);
  });

  it("passes the shell kinds a launch asks for to the runtime, so a sign-in runs one of them whatever the Default shell is", async () => {
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, "Sign in", "tool auth login", true, null,
      [TerminalShellKind.PowerShell, TerminalShellKind.CommandPrompt]));

    expect(app.context.sent(TerminalNames.launchMethod)).toEqual([{ shellId: null, folder: "/work", size: { cols: 80, rows: 24 },
      storedLimit: 104_857_600, environment: {}, notice: null, command: "tool auth login", opensTab: true, shellKinds: ["PowerShell", "CommandPrompt"] }]);
    expect(new TerminalLaunch(null).shellKinds).toEqual([]);
  });

  it("closes a launched terminal's tab for good and ends it as closing the tab does, so its end is Close", async () => {
    app.context.handlers.set(TerminalNames.closeMethod, async t => {
      app.exitSession(TerminalReference.fromJson(t).sessionId, null, EndedBy.Close);
      return null;
    });
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, "Sign in", "agent login"));

    await launched.closeAsync();

    expect([part.context.closed, part.context.closedForGood]).toEqual([["launched-1"], ["launched-1"]]);
    expect(app.context.sent(TerminalNames.closeMethod)).toEqual([{ sessionId: "launched-1" }]);
    expect(await launched.ended).toEqual(new TerminalEnd("Close", null));
  });

  it("closes a launched terminal once when it is asked to close again before the first close ends", async () => {
    app.context.handlers.set(TerminalNames.closeMethod, async t => {
      const sessionId: string = TerminalReference.fromJson(t).sessionId;
      const index: number = app.sessions.findIndex(u => u.sessionId === sessionId);
      if (index < 0)
        throw new Error(`The session ${sessionId} was not found.`);
      app.sessions.splice(index, 1);
      app.exitSession(sessionId, null, EndedBy.Close);
      return null;
    });
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));

    await Promise.all([launched.closeAsync(), launched.closeAsync()]);

    expect(app.context.sent(TerminalNames.closeMethod)).toEqual([{ sessionId: "launched-1" }]);
    expect(await launched.ended).toEqual(new TerminalEnd("Close", null));
  });

  it("has closed a launched terminal the runtime no longer has when it refuses the close, as when the person closed the tab, and passes on any other refusal", async () => {
    const refusal: Error = new Error("The runtime is busy.");
    app.context.handlers.set(TerminalNames.closeMethod, async t => {
      const sessionId: string = TerminalReference.fromJson(t).sessionId;
      if (sessionId === "launched-2")
        throw refusal;
      app.sessions.splice(app.sessions.findIndex(u => u.sessionId === sessionId), 1);
      app.exitSession(sessionId, null, EndedBy.Close);
      throw new Error(`The session ${sessionId} was not found.`);
    });
    const gone: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    const kept: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));

    await gone.closeAsync();

    await expect(kept.closeAsync()).rejects.toBe(refusal);
    expect(await gone.ended).toEqual(new TerminalEnd("Close", null));
    expect(app.sessions.map(t => t.sessionId)).toEqual(["launched-2"]);
  });

  it("closes a launched terminal's session without its tab once the terminal part stopped serving", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    stopServing();
    stopServing = () => undefined;

    await launched.closeAsync();

    expect([part.context.closed, app.context.sent(TerminalNames.closeMethod)]).toEqual([[], [{ sessionId: "launched-1" }]]);
  });

  it("closes nothing for a launched terminal that already ended, nor for one made without a close", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    app.exitSession("launched-1", 0);
    await launched.ended;

    await launched.closeAsync();
    await new LaunchedTerminal("session-1", new Promise<TerminalEnd>(() => undefined)).closeAsync();

    expect([part.context.closed, app.context.sent(TerminalNames.closeMethod)]).toEqual([[], []]);
  });

  it("asks the runtime to keep a launch without a tab alive over a reload only when the launch asks", async () => {
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false, null, [], true));
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false));

    expect(app.context.sent(TerminalNames.launchMethod).map(t => TerminalLaunchParams.fromJson(t).keepsAlive)).toEqual([true, false]);
    expect(new TerminalLaunch(null).keepsAlive).toBe(false);
  });

  it("attaches to an open terminal without a tab, writes to it, closes it through the runtime alone and hears its end, with no command's code", async () => {
    app.addSession("kept-1", "bash", "/work", null, false, false, null, false);
    app.context.handlers.set(TerminalNames.closeMethod, async t => {
      app.exitSession(TerminalReference.fromJson(t).sessionId, null, EndedBy.Close);
      return null;
    });

    const attached: LaunchedTerminal = await TerminalLauncher.attachAsync(app.context, "kept-1");
    await attached.writeAsync("status", { enter: true });
    await attached.closeAsync();

    expect([attached.sessionId, await attached.ended, await attached.commandEnded]).toEqual(["kept-1", new TerminalEnd("Close", null), null]);
    expect(app.context.sent(TerminalNames.writeMethod)).toEqual([{ sessionId: "kept-1", text: "status", enter: true }]);
    expect(app.context.sent(TerminalNames.closeMethod)).toEqual([{ sessionId: "kept-1" }]);
    expect([part.context.closed, part.context.opened, app.context.sent(TerminalNames.launchMethod)]).toEqual([[], [], []]);
    expect(app.context.listenerCount(TerminalNames.exitedEvent)).toBe(0);
  });

  it("closes an attached terminal with a tab through its tab, and ignores other terminals' ends", async () => {
    app.addSession("tabbed-1", "bash", "/work");
    const attached: LaunchedTerminal = await TerminalLauncher.attachAsync(app.context, "tabbed-1");
    app.exitSession("other", 1, EndedBy.Exit);

    await attached.closeAsync();
    app.exitSession("tabbed-1", 3, EndedBy.Exit);

    expect(part.context.closed).toEqual(["tabbed-1"]);
    expect(await attached.ended).toEqual(new TerminalEnd("Exit", 3));
  });

  it("ends every handle of one terminal as Detach when the runtime starts again, the launch's and each attach's", async () => {
    const launched: LaunchedTerminal = await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, null, false, null, [], true));
    const first: LaunchedTerminal = await TerminalLauncher.attachAsync(app.context, launched.sessionId);
    const second: LaunchedTerminal = await TerminalLauncher.attachAsync(app.context, launched.sessionId);

    TerminalLaunchEnds.detachAll();

    expect(await Promise.all([launched.ended, first.ended, second.ended])).toEqual([new TerminalEnd("Detach", null), new TerminalEnd("Detach", null),
      new TerminalEnd("Detach", null)]);
    expect(await launched.commandEnded).toBeNull();
    expect(app.context.listenerCount(TerminalNames.exitedEvent)).toBe(0);
  });

  it("hears an attached terminal's end that comes before the runtime lists it", async () => {
    app.addSession("kept-1", "bash", "/work", null, false, false, null, false);
    const listing: HeldAnswer = app.holdListings();
    const attaching: Promise<LaunchedTerminal> = TerminalLauncher.attachAsync(app.context, "kept-1");
    await vi.waitFor(() => expect(app.context.sent(TerminalNames.sessionsMethod).length).toBe(1), { timeout: SpecWait.milliseconds });
    app.exitSession("kept-1", 4, EndedBy.Exit);
    listing.resolve(null);

    expect(await (await attaching).ended).toEqual(new TerminalEnd("Exit", 4));
  });

  it("refuses to attach to a session no open terminal the app may reach has, passes on a failed listing, and stops listening either way", async () => {
    const missing: TerminalEndedException = await rejectionAsync(TerminalLauncher.attachAsync(app.context, "gone-1"), TerminalEndedException);
    expect(missing.sessionId).toBe("gone-1");
    const failure: Error = FakeRuntime.refusal("The runtime failed.");
    app.sessionsFailure = failure;

    await expect(TerminalLauncher.attachAsync(app.context, "gone-1")).rejects.toBe(failure);
    expect(app.context.listenerCount(TerminalNames.exitedEvent)).toBe(0);
  });

  it("refuses to attach while the terminal part isn't active, asking the runtime nothing", async () => {
    stopServing();

    await rejectionAsync(TerminalLauncher.attachAsync(app.context, "kept-1"), LaunchPartInactiveException);
    expect(app.context.sent(TerminalNames.sessionsMethod)).toEqual([]);
  });

  it("refuses a folder that no longer exists, naming it, and opens no tab", async () => {
    app.missingFolders.add("/gone");

    const refusal: LaunchFolderMissingException = await rejectionAsync(TerminalLauncher.openAsync(app.context, new TerminalLaunch("/gone", {}, null, null, "npm test")),
      LaunchFolderMissingException);

    expect([refusal.parameter, refusal.folder, refusal.message])
      .toEqual(["folder", "/gone", "The terminal wasn't launched, and nothing opened: folder /gone doesn't exist."]);
    expect(part.context.opened).toEqual([]);
    expect([app.context.listenerCount(TerminalNames.exitedEvent), app.context.listenerCount(TerminalNames.launchCommandEndedEvent),
      app.context.listenerCount(TerminalNames.promptStartedEvent)])
      .toEqual([0, 0, 0]);
  });

  it("passes on a launch the runtime fails, and stops listening", async () => {
    app.openFailure = new Error("The runtime is gone.");

    await expect(TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work", {}, null, null, "npm test"))).rejects.toThrow("The runtime is gone.");
    expect(part.context.opened).toEqual([]);
    expect([app.context.listenerCount(TerminalNames.exitedEvent), app.context.listenerCount(TerminalNames.launchCommandEndedEvent),
      app.context.listenerCount(TerminalNames.promptStartedEvent)])
      .toEqual([0, 0, 0]);
  });

  for (const { what, type, launch, parameter, message } of [
    new RefusalCase("a relative folder", LaunchArgumentRefusedException, new TerminalLaunch("work"), "folder", "folder must be an absolute path."),
    new RefusalCase("TERM", LaunchArgumentRefusedException, new TerminalLaunch("/work", { TERM: "secret-value" }), "environment.TERM", "environment.TERM is set by the terminal itself, so it can't be given."),
    new RefusalCase("COLORTERM", LaunchArgumentRefusedException, new TerminalLaunch("/work", { colorterm: "secret-value" }), "environment.colorterm",
      "environment.colorterm is set by the terminal itself, so it can't be given."),
    new RefusalCase("ZDOTDIR", LaunchArgumentRefusedException, new TerminalLaunch("/work", { ZDOTDIR: "secret-value" }), "environment.ZDOTDIR", "environment.ZDOTDIR is set by the terminal itself, so it can't be given."),
    new RefusalCase("a NOLDOVA_TERMINAL_ name", LaunchArgumentRefusedException, new TerminalLaunch("/work", { NOLDOVA_TERMINAL_NONCE: "secret-value" }), "environment.NOLDOVA_TERMINAL_NONCE",
      "environment.NOLDOVA_TERMINAL_NONCE is set by the terminal itself, so it can't be given."),
    new RefusalCase("a name that isn't portable", LaunchArgumentRefusedException, new TerminalLaunch("/work", { "A-B": "secret-value" }), "environment",
      "environment holds a name that isn't a portable variable name: a letter or _, then letters, digits or _."),
    new RefusalCase("names and values too long in all", LaunchArgumentRefusedException, new TerminalLaunch("/work", { A: "secret-value".repeat(2_730), B: "secret-value"
      .repeat(2_730),
      C: "secret-value".repeat(2_730), D: "secret-value".repeat(2_730), E: "secret-value".repeat(3) }), "environment",
      "environment must have at most 131072 characters of names and values in all."),
    new RefusalCase("a blank notice", LaunchArgumentRefusedException, new TerminalLaunch("/work", {}, " "), "notice", "notice must not be blank."),
    new RefusalCase("a blank title", LaunchTitleRefusedException, new TerminalLaunch("/work", {}, null, " "), "title", "title must not be blank and must have at most 200 characters."),
    new RefusalCase("an over-long title", LaunchTitleRefusedException, new TerminalLaunch("/work", {}, null, "t".repeat(201)), "title", "title must not be blank and must have at most 200 characters."),
    new RefusalCase("a blank command", LaunchArgumentRefusedException, new TerminalLaunch("/work", {}, null, null, " "), "command", "command must not be blank."),
    new RefusalCase("a command of two lines", LaunchArgumentRefusedException, new TerminalLaunch("/work", {}, null, null, "npm install\nnpm test"), "command",
      "command must not hold a control character, such as a line break, since the terminal types it as one line and enters it."),
    new RefusalCase("no minimum rows", LaunchRowsRefusedException, new TerminalLaunch("/work", {}, null, null, null, true, 0), "minimumRows", "minimumRows must be a whole number from 1 to 100."),
    new RefusalCase("a part of a row", LaunchRowsRefusedException, new TerminalLaunch("/work", {}, null, null, null, true, 1.5), "minimumRows", "minimumRows must be a whole number from 1 to 100."),
    new RefusalCase("more rows than a terminal takes", LaunchRowsRefusedException, new TerminalLaunch("/work", {}, null, null, null, true, 101), "minimumRows",
      "minimumRows must be a whole number from 1 to 100."),
    new RefusalCase("rows that aren't a number", LaunchRowsRefusedException, new TerminalLaunch("/work", {}, null, null, null, true, Number.NaN), "minimumRows",
      "minimumRows must be a whole number from 1 to 100."),
    new RefusalCase("minimum rows without a tab", LaunchRowsWithoutTabException, new TerminalLaunch("/work", {}, null, null, null, false, 16), "minimumRows",
      "minimumRows needs the launch's tab; an embedded terminal takes its rows from EmbeddedTerminal.open."),
    new RefusalCase("a shell kind that isn't one", LaunchArgumentRefusedException, new TerminalLaunch("/work", {}, null, null, null, true, null, [TerminalShellKind.Bash, UNKNOWN_SHELL_KIND]),
      "shellKinds.1", "shellKinds.1 must be one of PowerShell, CommandPrompt, Bash, Zsh, Fish, Wsl, Ssh, Other.")
  ])
    it(`refuses ${what} before anything opens, never naming a value`, async () => {
      const refusal: TerminalLaunchRefusedException = await rejectionAsync(TerminalLauncher.openAsync(app.context, launch), type);

      expect(refusal.parameter).toBe(parameter);
      expect(refusal.message).toBe(`The terminal wasn't launched, and nothing opened: ${message}`);
      expect(refusal.message).not.toContain("secret-value");
      expect(refusal.message).not.toContain("(Parameter");
      expect(app.context.requests).toEqual([]);
      expect(app.context.listenerCount(TerminalNames.exitedEvent)).toBe(0);
    });

  it("refuses every launch while the terminal part isn't active, and keeps a later part's service when an earlier one stops", async () => {
    const later: FakeRuntime = new FakeRuntime();
    const stopLater: () => void = TerminalPart.serve(later.context);
    stopServing();
    await TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work"));
    stopLater();

    expect(later.context.opened.map(t => t.instance)).toEqual(["launched-1"]);
    const refusal: LaunchPartInactiveException = await rejectionAsync(TerminalLauncher.openAsync(app.context, new TerminalLaunch("/work")), LaunchPartInactiveException);
    expect([refusal.parameter, refusal.message])
      .toEqual(["context", "The terminal wasn't launched, and nothing opened: the terminal's window part isn't active in this window."]);
    expect(app.context.sent(TerminalNames.launchMethod).length).toBe(1);
  });

  it("passes on an error that isn't a refusal", async () => {
    const unreadable: Record<string, string> = new Proxy<Record<string, string>>({}, {
      ownKeys: () => {
        throw new TypeError("The environment can't be read.");
      }
    });
    const launch: TerminalLaunch = new TerminalLaunch("/work", unreadable);

    await expect(TerminalLauncher.openAsync(app.context, launch)).rejects.toThrow(TypeError);
  });
});
