/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { computed, signal, type Signal, type WritableSignal } from "@angular/core";
import type { JsonObject } from "@noldova/context.json";
import type { MenuRowContribution, StatusBarItemState, TopBarAction, TopBarActionState } from "@noldova/desktop.window";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TerminalBroadcast } from "../../../src/app/services/terminal-broadcast.ts";
import { TerminalBroadcastControls } from "../../../src/app/services/terminal-broadcast-controls.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";
import { TerminalPartContext } from "../../fixtures/terminal-part-context.fixture.ts";

describe("TerminalBroadcastControls", () => {
  let context: TerminalPartContext;
  let broadcast: TerminalBroadcast;
  let controls: TerminalBroadcastControls;
  const groups: Map<string, WritableSignal<string | null>> = new Map<string, WritableSignal<string | null>>();
  const closers: Map<string, () => void> = new Map<string, () => void>();

  const open = (instance: string, group: string | null): void => {
    const where: WritableSignal<string | null> = signal<string | null>(group);
    groups.set(instance, where);
    const leave: () => void = broadcast.join(instance, { enterLineAsync: () => Promise.resolve(true) });
    const remove: () => void = broadcast.addTab("terminal.session", instance, { broadcastSessionId: () => instance, broadcastGroup: () => where() });
    closers.set(instance, () => {
      remove();
      leave();
    });
  };
  const drag = (instance: string, group: string | null): void => {
    groups.get(instance)?.set(group);
    broadcast.prune();
  };
  const rowsOf = (menu: JsonObject): string[] =>
    (context.menuGroups.get("terminal.broadcastRows")?.(menu) ?? []).map((t: MenuRowContribution) => `${t.command} ${t.label ?? ""} ${t.icon ?? ""}`);
  const buttonOf = (): string => {
    const state: TopBarActionState | undefined = context.topBarActions.get("terminal.broadcast")?.state();
    return Object.isUndefined(state) ? "none" : `${state.isHidden ? "hidden" : "shown"} ${state.icon} ${state.command} ${state.title}`;
  };
  const noteOf = (): string => {
    const state: StatusBarItemState | undefined = context.statusBarItems.get("terminal.broadcastNote")?.state();
    return Object.isUndefined(state) ? "none" : state.isHidden ? "hidden" : state.text;
  };
  const groupOne: JsonObject = { tabGroup: "1" };
  const groupTwo: JsonObject = { tabGroup: "2" };
  const look = (menu: JsonObject): string => `${controls.canToggleGroup(menu) ? "enabled" : "disabled"} ${controls.isGroupOn(menu) ? "pressed" : "up"} ${rowsOf(menu).join()}`;
  const broadcastRow: string = "terminal.broadcastInputToGroup Broadcast to this group cast";
  const stopRow: string = "terminal.broadcastInputToGroup Stop broadcasting to this group cancel";

  beforeEach(() => {
    groups.clear();
    closers.clear();
    context = new TerminalPartContext();
    broadcast = new TerminalBroadcast();
    controls = TerminalBroadcastControls.register(context, broadcast);
  });

  it("has one toggle per group, enabled from the group's second terminal on, pressed with Stop while on, whatever tab has the focus", () => {
    const button: Signal<string> = computed(() => look(groupOne));
    open("broadcast-1", "1");
    const one: string = button();
    open("broadcast-2", "1");
    const two: string = button();
    const firstFocused: string = button();
    controls.toggleGroup(groupOne);
    const on: string = button();
    const secondFocused: string = button();

    expect([one, two, firstFocused, on, secondFocused]).toEqual([
      `disabled up ${broadcastRow}`,
      `enabled up ${broadcastRow}`,
      `enabled up ${broadcastRow}`,
      `enabled pressed ${stopRow}`,
      `enabled pressed ${stopRow}`
    ]);
  });

  it("types into its own group's terminals only, takes in a terminal dragged into the group and drops one dragged out, and stops when one terminal is left", () => {
    open("broadcast-1", "1");
    open("broadcast-2", "1");
    open("broadcast-3", "2");
    const other: Signal<string> = computed(() => look(groupTwo));
    controls.toggleGroup(groupOne);
    const picked: string[] = [...broadcast.picked()];
    drag("broadcast-3", "1");
    const dragged: [string[], string] = [[...broadcast.picked()], other()];
    drag("broadcast-3", "2");
    drag("broadcast-2", "2");

    expect([picked, dragged, broadcast.isOn, look(groupOne), other()]).toEqual([
      ["broadcast-1", "broadcast-2"],
      [["broadcast-1", "broadcast-2", "broadcast-3"], `disabled up ${broadcastRow}`],
      false,
      `disabled up ${broadcastRow}`,
      `enabled up ${broadcastRow}`
    ]);
  });

  it("stops a group's broadcast when a tab closes and leaves one terminal, and is disabled again at once", () => {
    const button: Signal<string> = computed(() => look(groupOne));
    open("broadcast-1", "1");
    open("broadcast-2", "1");
    controls.toggleGroup(groupOne);
    const on: string = button();

    closers.get("broadcast-2")?.();

    expect([on, button(), broadcast.isOn]).toEqual([`enabled pressed ${stopRow}`, `disabled up ${broadcastRow}`, false]);
  });

  it("shows every group's button pressed while all terminals share, also in a group of one, and ends the sharing for all from there", () => {
    open("broadcast-1", "1");
    open("broadcast-2", "2");
    const off: string[] = [look(groupOne), look(groupTwo)];
    broadcast.pickAll();
    const on: string[] = [look(groupOne), look(groupTwo), look({ tabGroup: "3" })];

    controls.toggleGroup(groupTwo);

    const stopAllRow: string = "terminal.broadcastInputToGroup Stop broadcasting cancel";
    expect([off, on, look(groupOne), broadcast.isOn]).toEqual([
      [`disabled up ${broadcastRow}`, `disabled up ${broadcastRow}`],
      [`enabled pressed ${stopAllRow}`, `enabled pressed ${stopAllRow}`, `disabled up ${broadcastRow}`],
      `disabled up ${broadcastRow}`,
      false
    ]);
  });

  it("takes only its own terminals out when a group's button ends the sharing of single ones", () => {
    for (const [name, group] of [["broadcast-1", "1"], ["broadcast-2", "2"], ["broadcast-3", "2"]] as const) {
      open(name, group);
      broadcast.toggle(name);
    }

    controls.toggleGroup(groupOne);

    expect([[...broadcast.picked()], look(groupOne), look(groupTwo).startsWith("enabled pressed")]).toEqual([["broadcast-2", "broadcast-3"], `disabled up ${broadcastRow}`, true]);
  });

  it("leaves a group button with no group, or arguments that aren't an object, disabled and doing nothing", () => {
    open("broadcast-1", "1");
    open("broadcast-2", "1");

    for (const value of [{ tabGroup: "" }, {}, ["1"], null, { tabGroup: 1 }])
      controls.toggleGroup(value);

    expect([broadcast.isOn, controls.canToggleGroup({}), controls.isGroupOn(null), rowsOf({})]).toEqual([false, false, false, []]);
  });

  it("shows on the top button that not every terminal got the last line, until they do", async () => {
    context.changeSetting("terminal.broadcastScope", "All");
    open("broadcast-1", "1");
    open("broadcast-2", "2");
    broadcast.pickAll();
    const enter = (line: { readonly text: string; readonly end: string } | null): void =>
      broadcast.enter("broadcast-1", () => undefined, t => Promise.resolve({ line: Object.isNull(line) ? null : { ...line, receivers: t }, held: Object.isNull(line) ? "Tab" : null }));

    const before: string = noteOf();
    enter(null);
    await vi.waitFor(() => expect(buttonOf()).toBe("shown error terminal.stopBroadcastingInput Stop broadcasting. The last line may not have reached every terminal"), { timeout: SpecWait.milliseconds });
    const said: string = noteOf();
    enter({ text: "ls", end: "\r" });

    await vi.waitFor(() => expect(buttonOf()).toBe("shown cancel terminal.stopBroadcastingInput Stop broadcasting"), { timeout: SpecWait.milliseconds });
    // On Windows the warning about secrets shows while nothing else is to say.
    const quiet: string = navigator.platform.startsWith("Win") ? "Don't type a secret that shows: each line goes to all at Enter" : "hidden";
    expect([before, said, noteOf()]).toEqual([quiet, "Not shared: Tab was used", quiet]);
  });

  it("hides the group buttons under All terminals and shows one top button for the window, enabled from its second terminal, that turns into Stop while on", () => {
    context.changeSetting("terminal.broadcastScope", "All");
    open("broadcast-1", "1");
    open("broadcast-2", "2");
    const off: string = buttonOf();
    controls.toggleGroup(groupOne);
    broadcast.pickAll();
    const on: string = buttonOf();
    broadcast.stop();

    expect([controls.isPerGroup, look(groupOne), off, on, buttonOf()]).toEqual([
      false,
      "disabled up ",
      "shown cast terminal.broadcastInputToAll Broadcast to all terminals",
      "shown cancel terminal.stopBroadcastingInput Stop broadcasting",
      "shown cast terminal.broadcastInputToAll Broadcast to all terminals"
    ]);
  });

  it("stops a running broadcast when the scope switches either way, and leaves it running when the same scope is set again", () => {
    open("broadcast-1", "1");
    open("broadcast-2", "1");
    controls.toggleGroup(groupOne);
    context.changeSetting("terminal.broadcastScope", "Group");
    const kept: boolean = broadcast.isOn;
    context.changeSetting("terminal.broadcastScope", "All");
    const toAll: [boolean, string] = [broadcast.isOn, buttonOf()];
    broadcast.pickAll();
    const running: string = buttonOf();
    context.changeSetting("terminal.broadcastScope", undefined);

    expect([kept, toAll, running, broadcast.isOn, buttonOf(), rowsOf(groupTwo)]).toEqual([
      true,
      [false, "shown cast terminal.broadcastInputToAll Broadcast to all terminals"],
      "shown cancel terminal.stopBroadcastingInput Stop broadcasting",
      false,
      "hidden cast terminal.broadcastInputToAll Broadcast to all terminals",
      [broadcastRow]
    ]);
  });

  it("starts in the scope the setting holds, and once ended neither updates its button, supplies rows nor follows the setting", () => {
    open("broadcast-1", "1");
    open("broadcast-2", "1");
    const other: TerminalPartContext = new TerminalPartContext();
    other.changeSetting("terminal.broadcastScope", "All");
    const started: TerminalBroadcastControls = TerminalBroadcastControls.register(other, broadcast);
    const action: TopBarAction | undefined = other.topBarActions.get("terminal.broadcast");
    started.end();
    controls.end();

    broadcast.pickAll();
    other.changeSetting("terminal.broadcastScope", "Group");

    expect([started.isPerGroup, action?.state().icon, action?.state().isHidden, other.menuGroups.has("terminal.broadcastRows"),
      context.menuGroups.has("terminal.broadcastRows"), broadcast.isOn]).toEqual([false, "cast", false, false, false, true]);
  });
});
