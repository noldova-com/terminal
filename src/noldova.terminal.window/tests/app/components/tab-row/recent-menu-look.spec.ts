/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ApplicationRef, createComponent, EnvironmentInjector, type ComponentRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";

import type { CommandContribution, IWindowPartContext, MenuRowContribution } from "@noldova/desktop.window";
import { TerminalCommandRecorded } from "@noldova/terminal.protocol";
import { DefaultTheme, IconButtonComponent } from "@noldova/ui.components.angular";
import { AppearanceFixture, KitStylesheetFixture } from "@noldova/ui.components.angular/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import menus from "@noldova/terminal/menus.json" with { type: "json" };

import { RecentCommands } from "../../../../src/app/services/recent-commands.ts";
import { TerminalPart } from "../../../../src/app/services/terminal-part.ts";
import { TerminalFeature } from "../../../../src/app/enums/terminal-feature.ts";
import { TerminalStart } from "../../../../src/app/services/terminal-start.ts";
import { TerminalWindowPart } from "../../../../src/app/services/terminal-window-part.ts";
import { FakeRuntime } from "../../../fixtures/fake-runtime.fixture.ts";

class TabRowSubmenu {
  public readonly name: string;
  public readonly title: string;
  public readonly icon: string;

  public constructor(name: string, title: string, icon: string) {
    this.name = name;
    this.title = title;
    this.icon = icon;
  }
}

class DrawnButton {
  public readonly label: string | null;
  public readonly icon: string;
  public readonly left: number;
  public readonly top: number;
  public readonly width: number;
  public readonly height: number;
  public readonly glyphWidth: number;
  public readonly glyphHeight: number;
  public readonly fontSize: number;

  public constructor(button: HTMLButtonElement, glyph: HTMLElement) {
    const rem: number = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const box: DOMRect = button.getBoundingClientRect();
    const drawn: DOMRect = glyph.getBoundingClientRect();
    this.label = button.getAttribute("aria-label");
    this.icon = glyph.textContent.trim();
    this.left = box.left / rem;
    this.top = box.top / rem;
    this.width = box.width / rem;
    this.height = box.height / rem;
    this.glyphWidth = drawn.width / rem;
    this.glyphHeight = drawn.height / rem;
    this.fontSize = Number.parseFloat(getComputedStyle(glyph).fontSize) / rem;
  }
}

const desktopSubmenuGlyph: string = "keyboard_arrow_down";
const recentMenu: string = "terminal.recentMenu";
const shellMenu: string = "terminal.shellMenu";

function submenus(): readonly TabRowSubmenu[] {
  const row = menus.groups.find(t => t.name === "terminal.tabRowActions");
  return (row?.items ?? []).flatMap(item => {
    const place = "submenu" in item ? menus.places.find(t => t.name === item.submenu) : undefined;
    return Object.isUndefined(place) ? [] : [new TabRowSubmenu(place.name, place.title, "icon" in place && Object.isString(place.icon) ? place.icon : desktopSubmenuGlyph)];
  });
}

describe("The tab row's recent-commands button", () => {
  let takeBackFeatures: () => void = () => undefined;

  beforeEach(() => {
    takeBackFeatures = TerminalStart.offer(TerminalFeature.Undo);
  });

  let buttons: ComponentRef<IconButtonComponent>[] = [];
  let row: HTMLElement | null = null;

  afterEach(() => {
    takeBackFeatures();
    for (const button of buttons)
      button.destroy();
    buttons = [];
    row?.remove();
    row = null;
    AppearanceFixture.reset();
  });

  async function drawAsync(shown: readonly TabRowSubmenu[]): Promise<readonly DrawnButton[]> {
    const injector: EnvironmentInjector = TestBed.inject(EnvironmentInjector);
    const application: ApplicationRef = TestBed.inject(ApplicationRef);
    row = document.body.appendChild(document.createElement("div"));
    row.style.display = "flex";
    for (const submenu of shown) {
      const host: HTMLButtonElement = row.appendChild(document.createElement("button"));
      host.type = "button";
      const button: ComponentRef<IconButtonComponent> = createComponent(IconButtonComponent, { environmentInjector: injector, hostElement: host });
      button.setInput("icon", submenu.icon);
      button.setInput("label", submenu.title);
      application.attachView(button.hostView);
      buttons.push(button);
    }
    application.tick();
    const glyphs: HTMLElement[] = [...row.querySelectorAll<HTMLElement>(".nol-icon-button-glyph")];
    for (const glyph of glyphs)
      await document.fonts.load(`${getComputedStyle(glyph).fontSize} ${getComputedStyle(glyph).fontFamily}`, glyph.textContent);
    await document.fonts.ready;
    return [...row.querySelectorAll<HTMLButtonElement>("button")].map((button, index) => new DrawnButton(button, glyphs[index] ?? button));
  }

  it("declares the history icon and its title for the recent-commands place, and keeps the chevron for the new-terminal menu", () => {
    expect(submenus()).toEqual([new TabRowSubmenu(shellMenu, "Choose a shell", desktopSubmenuGlyph), new TabRowSubmenu(recentMenu, "Recent commands", "history")]);
  });

  it("gives every recent-command row a command of its own that holds no key, so a key bound to What changed shows on none of them", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const part: TerminalWindowPart = new TerminalWindowPart();
    await part.activateAsync(runtime.context);
    const removes: (() => void)[] = [new TerminalCommandRecorded("s1", 1, "e1", true, [], 2, false, "make"), new TerminalCommandRecorded("s1", 2, "e2", true, [], 0, false, "ls")]
      .map(t => RecentCommands.add(t, () => undefined));

    try {
      const rows: readonly MenuRowContribution[] = runtime.context.menuGroups.get("terminal.recentList")?.({}) ?? [];
      const commands: readonly (CommandContribution | undefined)[] = rows.map(row => runtime.context.commands.find(t => t.name === row.command));
      expect(rows.map(t => t.command)).toEqual(["terminal.showRecentChanges", "terminal.showRecentChanges"]);
      expect(commands.map(t => [t?.name, t?.defaultKey ?? null])).toEqual([["terminal.showRecentChanges", null], ["terminal.showRecentChanges", null]]);
    }
    finally {
      for (const remove of removes)
        remove();
      await part.deactivateAsync();
      const served: IWindowPartContext | null = TerminalPart.context;
      if (!Object.isNull(served))
        TerminalPart.serve(served)();
    }
  });

  it.each(AppearanceFixture.modes)("draws the history glyph as one square icon, not its name spelled out, the same size and line as the chevron beside it, in %s mode", async mode => {
    await KitStylesheetFixture.ensureAsync();
    AppearanceFixture.apply(DefaultTheme.theme, mode);

    const [shell, recent] = await drawAsync(submenus());

    expect(shell?.icon).toBe(desktopSubmenuGlyph);
    expect(recent?.icon).toBe("history");
    expect(recent?.label).toBe("Recent commands");
    expect(recent?.width).toBeCloseTo(shell?.width ?? 0, 3);
    expect(recent?.height).toBeCloseTo(shell?.height ?? 0, 3);
    expect(recent?.top).toBeCloseTo(shell?.top ?? 0, 3);
    expect(recent?.left).toBeCloseTo((shell?.left ?? 0) + (shell?.width ?? 0), 3);
    expect(recent?.glyphWidth).toBeCloseTo(recent?.fontSize ?? 0, 2);
    expect(recent?.glyphWidth).toBeCloseTo(shell?.glyphWidth ?? 0, 3);
    expect(recent?.glyphHeight).toBeCloseTo(shell?.glyphHeight ?? 0, 3);
  });
});
