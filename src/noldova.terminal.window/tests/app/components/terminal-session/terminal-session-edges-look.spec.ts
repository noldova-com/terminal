/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TestBed } from "@angular/core/testing";
import { TerminalNames, TerminalResizeParams } from "@noldova/terminal.protocol";
import { AppearanceFixture, KitStylesheetFixture } from "@noldova/ui.components.angular/testing";
import { AppearanceService, ModePreference, Typography } from "@noldova/ui.components.angular";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { TerminalSessionComponent } from "../../../../src/app/components/terminal-session/terminal-session.component.ts";
import { Resources } from "../../../../src/resources.ts";
import { DrawnWait } from "../../../fixtures/drawn-wait.fixture.ts";
import { PaneHost } from "../../../fixtures/pane-host.fixture.ts";

class TabPlace {
  public readonly name: string;
  public readonly inlineSize: string;
  public readonly blockSize: string;

  public constructor(name: string, inlineSize: string, blockSize: string) {
    this.name = name;
    this.inlineSize = inlineSize;
    this.blockSize = blockSize;
  }
}

class EdgeCase {
  public readonly place: TabPlace;
  public readonly mode: ModePreference;

  public constructor(place: TabPlace, mode: ModePreference) {
    this.place = place;
    this.mode = mode;
  }
}

class Edges {
  public readonly start: number;
  public readonly end: number;
  public readonly column: number;

  public constructor(start: number, end: number, column: number) {
    this.start = start;
    this.end = end;
    this.column = column;
  }
}

describe("TerminalSessionComponent edges", () => {
  const screenshots: string = "../../../../../../_build/window/screenshots";
  const places: readonly TabPlace[] = [new TabPlace("docked", "40rem", "12rem"), new TabPlace("full-window", "80rem", "40rem")];
  const cases: readonly EdgeCase[] = places.flatMap(t => [ModePreference.Light, ModePreference.Dark].map(u => new EdgeCase(t, u)));
  let host: PaneHost<TerminalSessionComponent> | null = null;

  afterEach(() => {
    host?.fixture.destroy();
    host = null;
    AppearanceFixture.reset();
  });

  const tabContentInset = (element: HTMLElement): number => {
    const probe: HTMLElement = document.createElement("div");
    probe.style.paddingInlineStart = "var(--nol-content-padding-inline)";
    element.append(probe);
    const inset: number = Number.parseFloat(getComputedStyle(probe).paddingInlineStart);
    probe.remove();
    return inset;
  };

  const edgesOf = (shown: PaneHost<TerminalSessionComponent>): Edges => {
    const box: DOMRect = shown.element.getBoundingClientRect();
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const sent: unknown = shown.runtime.context.sent(TerminalNames.resizeMethod).at(-1);
    const columns: number = Object.isUndefined(sent) ? 1 : TerminalResizeParams.fromJson(sent).size.columns;
    return new Edges(screen.left - box.left, box.right - screen.right, screen.width / columns);
  };

  for (const { place, mode } of cases)
    it(`starts its text where the tab's label starts, the kit's content inset in from its edge, and ends it that inset and the two columns kept for the changes mark from the other edge, ${place.name}, in ${mode} mode`, async () => {
      await KitStylesheetFixture.ensureAsync();
      const shown: PaneHost<TerminalSessionComponent> = new PaneHost(TerminalSessionComponent, true, { instance: "s1", title: "PowerShell" });
      host = shown;
      shown.element.style.inlineSize = place.inlineSize;
      shown.element.style.blockSize = place.blockSize;
      const appearance: AppearanceService = TestBed.inject(AppearanceService);
      appearance.setModePreference(mode);
      appearance.setTypography(new Typography());
      TestBed.tick();
      await shown.attachedAsync();
      await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod).length).toBeGreaterThan(0), { timeout: DrawnWait.milliseconds });
      shown.runtime.output("s1", 0, "PS C:\\Users\\me> ");
      await page.screenshot({ element: shown.element, path: `${screenshots}/terminal-session-edges-${place.name}-${mode.toLowerCase()}.png` });

      const inset: number = tabContentInset(shown.element);
      const edges: Edges = edgesOf(shown);

      expect(edges.start).toBeCloseTo(inset, 1);
      const reserved: number = inset + Resources.changesMarkReservedColumns * edges.column;
      expect(edges.end).toBeGreaterThanOrEqual(reserved - 0.05);
      expect(edges.end).toBeLessThan(reserved + edges.column);
    });
});
