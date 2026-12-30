/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import { CommandColors } from "../../../src/app/models/command-colors.ts";
import type { TerminalAppearance } from "../../../src/app/models/terminal-appearance.ts";
import { TerminalThemeReader } from "../../../src/app/services/terminal-theme-reader.ts";
import { Contrast } from "../../fixtures/contrast.fixture.ts";
import { EmulatedMediaFixture } from "../../fixtures/emulated-media.fixture.ts";

class ContrastCase {
  public readonly theme: string;
  public readonly canvas: string;
  public readonly highlight: string;
  public readonly isDark: boolean;

  public constructor(theme: string, canvas: string, highlight: string, isDark: boolean) {
    this.theme = theme;
    this.canvas = canvas;
    this.highlight = highlight;
    this.isDark = isDark;
  }
}

class ThemeHarness {
  public static readonly elements: HTMLElement[] = [];

  public static create(properties: Readonly<Record<string, string>>, parent: HTMLElement = document.body): HTMLElement {
    const element: HTMLElement = document.createElement("div");
    for (const [name, value] of Object.entries(properties))
      element.style.setProperty(name, value);
    parent.append(element);
    ThemeHarness.elements.push(element);
    return element;
  }

  public static async forceColorsAsync(scheme: string = "light"): Promise<void> {
    await EmulatedMediaFixture.emulateAsync("prefers-color-scheme", scheme);
    await EmulatedMediaFixture.emulateAsync("forced-colors", "active");
  }

  public static async resetAsync(): Promise<void> {
    await EmulatedMediaFixture.resetAsync();
    for (const element of ThemeHarness.elements.splice(0))
      element.remove();
  }

  public static computed(color: string): string {
    return getComputedStyle(ThemeHarness.create({ color, "forced-color-adjust": "none" })).color;
  }

  public static inactive(properties: Readonly<Record<string, string>>): string | undefined {
    return TerminalThemeReader.read(ThemeHarness.create(properties), 13).theme.selectionInactiveBackground;
  }

  public static channel(from: number, to: number, opacity: number): number {
    return from + Math.round((to - from) * opacity);
  }
}

describe("TerminalThemeReader", () => {
  afterEach(() => ThemeHarness.resetAsync());

  it("takes the pane's colors and the default font at the size given, and a white cursor accent, leaving the ANSI colors and selection to xterm without terminal tokens", () => {
    const appearance: TerminalAppearance = TerminalThemeReader.read(ThemeHarness.create({ "background-color": "#ffffff", "color": "#1f1f1f" }), 13);

    expect(appearance.theme).toMatchObject({
      background: "rgb(255, 255, 255)",
      foreground: "rgb(31, 31, 31)",
      cursor: "rgb(31, 31, 31)",
      cursorAccent: "#ffffff"
    });
    expect(["selectionBackground", "selectionInactiveBackground", "selectionForeground", "black", "red", "brightWhite"]
      .filter(t => Object.hasOwn(appearance.theme, t)))
      .toEqual([]);
    expect([appearance.fontFamily, appearance.fontSize]).toEqual(["\"Noldova Mono\", ui-monospace, \"Cascadia Mono\", Consolas, monospace", 13]);
  });

  it("takes a black cursor accent in dark mode, and the theme's own tokens and code font, but not the kit's terminal text size", () => {
    const appearance: TerminalAppearance = TerminalThemeReader.read(ThemeHarness.create({
      "color-scheme": "dark",
      "background-color": "#1f1f1f",
      "color": "#cccccc",
      "--nol-accent": "#0078d4",
      "--nol-selected": "#264f78",
      "--nol-terminal-ansi-red": " #ff0000 ",
      "--nol-font-mono": "\"Cascadia Mono\", monospace",
      "--nol-text-terminal": "21px"
    }), 15);

    expect(appearance.theme).toMatchObject({
      cursor: "#0078d4",
      cursorAccent: "#000000",
      selectionBackground: "#264f78",
      red: "#ff0000"
    });
    expect(Object.hasOwn(appearance.theme, "green")).toBe(false);
    expect([appearance.fontFamily, appearance.fontSize]).toEqual(["\"Cascadia Mono\", monospace", 15]);
  });

  it("takes the kit's terminal cursor, selection and selection text tokens over the accent and selected tokens", () => {
    const appearance: TerminalAppearance = TerminalThemeReader.read(ThemeHarness.create({
      "--nol-accent": "#0078d4",
      "--nol-selected": "#264f78",
      "--nol-terminal-cursor": " #cccccc ",
      "--nol-terminal-selection": "#add6ff",
      "--nol-terminal-selection-foreground": "#3b3b3b"
    }), 13);

    expect(appearance.theme).toMatchObject({ cursor: "#cccccc", selectionBackground: "#add6ff", selectionForeground: "#3b3b3b" });
    expect(Object.hasOwn(appearance.theme, "selectionInactiveBackground")).toBe(false);
  });

  it("keeps its own background clear in a see-through window, in every color form, and opaque otherwise", () => {
    const solid: HTMLElement = ThemeHarness.create({ "background-color": "rgb(16, 32, 48)" });
    const mixed: readonly HTMLElement[] = ["color(srgb 0.2 0.4 0.6 / 0.5)", "color(srgb 0.2 0.4 0.6)", "color(srgb 0.00000006 0.4 0.6)", "color(srgb -0.1 0.4 1.2)", "hsl(210 50% 40%)", "oklch(1 0 0)"]
      .map(t => ThemeHarness.create({ "background-color": t }));

    expect([TerminalThemeReader.read(solid, 13), ...[solid, ...mixed].map(t => TerminalThemeReader.read(t, 13, true))].map(t => t.theme.background))
      .toEqual(["rgb(16, 32, 48)", "rgba(16, 32, 48, 0)", "rgba(51, 102, 153, 0)", "rgba(51, 102, 153, 0)", "rgba(0, 102, 153, 0)", "rgba(0, 102, 255, 0)",
        "rgba(51, 102, 153, 0)", "rgba(255, 255, 255, 0)"]);
  });

  it("draws on the view surface token while the window is translucent, where nothing behind the pane is painted, and on the nearest painted background without it", () => {
    const host: HTMLElement = ThemeHarness.create({ "background-color": "rgb(255, 255, 255)" });
    const pane: HTMLElement = ThemeHarness.create({ "--nol-view-surface": "rgb(10, 20, 30)" }, ThemeHarness.create({}, host));
    const bare: HTMLElement = ThemeHarness.create({}, ThemeHarness.create({}, host));

    expect([TerminalThemeReader.readBackground(pane, true), TerminalThemeReader.readBackground(pane), TerminalThemeReader.readBackground(bare, true),
      TerminalThemeReader.read(pane, 13, true).theme.background]).toEqual(["rgb(10, 20, 30)", "rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgba(10, 20, 30, 0)"]);
  });

  it.each([
    ["a dark box in a light panel", "#f8f8f8", "rgb(31, 31, 31)", "rgb(31, 31, 31)"],
    ["a light box in a dark panel", "#181818", "rgb(255, 255, 255)", "rgb(255, 255, 255)"],
    ["a box whose color has another form", "#f8f8f8", "color(srgb 0.2 0.4 0.6)", "color(srgb 0.2 0.4 0.6)"],
    ["a box that lets the panel through", "#f8f8f8", "rgba(31, 31, 31, 0.5)", "color(srgb 0.972549 0.972549 0.972549 / 0.6)"],
    ["a box that lets the panel through, in another form", "#f8f8f8", "color(srgb 0.2 0.4 0.6 / 0.5)", "color(srgb 0.972549 0.972549 0.972549 / 0.6)"],
    ["a box that paints nothing", "#f8f8f8", "transparent", "color(srgb 0.972549 0.972549 0.972549 / 0.6)"]
  ])("takes a solid background nearer than the see-through panel, else the panel's: %s", (_, panel, box, expected) => {
    const surface: string = `color-mix(in srgb, ${panel} 60%, transparent)`;
    const group: HTMLElement = ThemeHarness.create({ "--nol-view-surface": surface, "background-color": surface }, ThemeHarness.create({ "background-color": "rgb(255, 0, 0)" }));
    const pane: HTMLElement = ThemeHarness.create({}, ThemeHarness.create({}, ThemeHarness.create({ "background-color": box }, group)));

    expect(TerminalThemeReader.readBackground(pane, true)).toBe(expected);
  });

  it.each<[string, readonly Readonly<Record<string, string>>[], string]>([
    ["the inner of two solid boxes", [{ "background-color": "rgb(255, 255, 255)" }, { "background-color": "rgb(31, 31, 31)" }], "rgb(31, 31, 31)"],
    ["the outer box when the inner one lets it through", [{ "background-color": "rgb(31, 31, 31)" }, { "background-color": "rgba(255, 255, 255, 0.5)" }], "rgb(31, 31, 31)"],
    ["the panel behind a wrapper without a box", [{ "background-color": "rgb(31, 31, 31)", display: "contents" }], "color(srgb 0.972549 0.972549 0.972549 / 0.6)"],
    ["the solid box behind a wrapper without a box", [{ "background-color": "rgb(255, 255, 255)" }, { "background-color": "rgb(31, 31, 31)", display: "contents" }], "rgb(255, 255, 255)"]
  ])("takes the nearest solid background that is painted in a see-through panel: %s", (_, boxes, expected) => {
    const surface: string = "color-mix(in srgb, #f8f8f8 60%, transparent)";
    const group: HTMLElement = ThemeHarness.create({ "--nol-view-surface": surface, "background-color": surface });
    const inner: HTMLElement = boxes.reduce<HTMLElement>((parent, box) => ThemeHarness.create(box, parent), group);

    expect(TerminalThemeReader.readBackground(ThemeHarness.create({}, inner), true)).toBe(expected);
  });

  it("passes over a wrapper without a box in a solid window", () => {
    const box: HTMLElement = ThemeHarness.create({ "background-color": "rgb(255, 255, 255)" });
    const wrapper: HTMLElement = ThemeHarness.create({ "background-color": "rgb(31, 31, 31)", display: "contents" }, box);

    expect(TerminalThemeReader.readBackground(ThemeHarness.create({}, wrapper))).toBe("rgb(255, 255, 255)");
  });

  it("takes a solid background nearer than a panel whose view surface is fully clear", () => {
    const group: HTMLElement = ThemeHarness.create({ "--nol-view-surface": "color-mix(in srgb, #ffffff 0%, transparent)", "--nol-terminal-background": "#ffffff" });
    const pane: HTMLElement = ThemeHarness.create({}, ThemeHarness.create({ "background-color": "rgb(31, 31, 31)" }, group));

    expect(TerminalThemeReader.read(pane, 13, true).theme.background).toBe("rgba(31, 31, 31, 0)");
  });

  it("takes a solid background up to the page's root when the root names the view surface", () => {
    const root: HTMLElement = document.documentElement;
    root.style.setProperty("--nol-view-surface", "rgb(10 20 30 / 0.5)");
    onTestFinished(() => {
      root.style.removeProperty("--nol-view-surface");
    });
    const boxed: HTMLElement = ThemeHarness.create({}, ThemeHarness.create({ "background-color": "rgb(31, 31, 31)" }));

    expect([boxed, ThemeHarness.create({})].map(t => TerminalThemeReader.readBackground(t, true))).toEqual(["rgb(31, 31, 31)", "rgba(10, 20, 30, 0.5)"]);
  });

  it("keeps the terminal's color as the one its text stands on when the view surface is fully clear and has lost its own", () => {
    const pane: HTMLElement = ThemeHarness.create({ "--nol-view-surface": "color-mix(in srgb, #ffffff 0%, transparent)", "--nol-terminal-background": "#ffffff" });

    expect(TerminalThemeReader.read(pane, 13, true).theme.background).toBe("rgba(255, 255, 255, 0)");
  });

  it("draws on the terminal's own color where nothing behind the pane is painted, clear in a see-through window and as the token names it otherwise", () => {
    const pane: HTMLElement = ThemeHarness.create({ "--nol-terminal-background": "#1f1f1f" });

    expect([false, true].map(t => TerminalThemeReader.read(pane, 13, t).theme.background)).toEqual(["#1f1f1f", "rgba(31, 31, 31, 0)"]);
  });

  it("reads the same colors in a window that isn't see-through whether or not the kit names a view surface", () => {
    const colors: Record<string, string> = { "background-color": "rgb(16, 32, 48)", "color": "rgb(200, 210, 220)", "--nol-terminal-background": "#ffffff" };
    const [plain, named] = [colors, { ...colors, "--nol-view-surface": "color-mix(in srgb, #ff0000 50%, transparent)" }].map(t => TerminalThemeReader.read(ThemeHarness.create(t), 13));

    expect(named).toEqual(plain);
    expect(named?.theme).toMatchObject({ background: "rgb(16, 32, 48)", foreground: "rgb(200, 210, 220)" });
  });

  it("draws on the nearest background painted behind the pane, past those that paint nothing in either color form", () => {
    const host: HTMLElement = ThemeHarness.create({ "background-color": "#102030" });
    const clear: HTMLElement = ThemeHarness.create({ "background-color": "rgba(1, 2, 3, 0)" }, ThemeHarness.create({ "background-color": "color(srgb 1 0 0 / 0)" }, host));

    expect(TerminalThemeReader.read(ThemeHarness.create({}, clear), 13).theme).toMatchObject({ background: "rgb(16, 32, 48)" });
    expect(TerminalThemeReader.readBackground(ThemeHarness.create({}, ThemeHarness.create({ "background-color": "rgb(0, 0, 0)" }, host)))).toBe("rgb(0, 0, 0)");
    expect(TerminalThemeReader.readBackground(ThemeHarness.create({}, ThemeHarness.create({ "background-color": "rgba(0, 0, 0, 0.5)" }, host))))
      .toBe("rgba(0, 0, 0, 0.5)");
  });

  it("draws on the view surface token while the window is translucent, where nothing behind the pane is painted, and on the nearest painted background without it", () => {
    const host: HTMLElement = ThemeHarness.create({ "background-color": "rgb(255, 255, 255)" });
    const pane: HTMLElement = ThemeHarness.create({ "--nol-view-surface": "rgb(10, 20, 30)" }, ThemeHarness.create({}, host));
    const bare: HTMLElement = ThemeHarness.create({}, ThemeHarness.create({}, host));

    expect([TerminalThemeReader.readBackground(pane, true), TerminalThemeReader.readBackground(pane), TerminalThemeReader.readBackground(bare, true),
      TerminalThemeReader.read(pane, 13, true).theme.background]).toEqual(["rgb(10, 20, 30)", "rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgba(10, 20, 30, 0)"]);
  });

  it("keeps the terminal's color as the one its text stands on when the view surface is fully clear and has lost its own", () => {
    const pane: HTMLElement = ThemeHarness.create({ "--nol-view-surface": "color-mix(in srgb, #ffffff 0%, transparent)", "--nol-terminal-background": "#ffffff" });

    expect(TerminalThemeReader.read(pane, 13, true).theme.background).toBe("rgba(255, 255, 255, 0)");
  });

  it("gives xterm the kit's scrollbar size in pixels, 0 without the kit, and an overview ruler border and slider that paint nothing, since the pane draws the kit's scrollbar", () => {
    const rem: number = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const kit: TerminalAppearance = TerminalThemeReader.read(ThemeHarness.create({ "--nol-scrollbar-size": "0.375rem" }), 13);
    const plain: TerminalAppearance = TerminalThemeReader.read(ThemeHarness.create({}), 13);

    expect([kit.scrollbarSize, plain.scrollbarSize, kit.theme.overviewRulerBorder, kit.theme.scrollbarSliderBackground, kit.theme.scrollbarSliderHoverBackground,
      kit.theme.scrollbarSliderActiveBackground])
      .toEqual([0.375 * rem, 0, "#00000000", "#00000000", "#00000000", "#00000000"]);
    expect(ThemeHarness.elements.map(t => t.childElementCount)).toEqual([0, 0]);
  });

  it("gives xterm the kit's scrollbar size for a pane read inside a hidden subtree, which lays nothing out", () => {
    const rem: number = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const hidden: HTMLElement = ThemeHarness.create({ display: "none", "--nol-scrollbar-size": "0.375rem" });

    const appearance: TerminalAppearance = TerminalThemeReader.read(ThemeHarness.create({}, hidden), 13);

    expect([appearance.scrollbarSize, hidden.getBoundingClientRect().width]).toEqual([0.375 * rem, 0]);
  });

  it("draws on the kit's terminal background when nothing behind the pane paints, and on nothing without the kit", () => {
    expect(TerminalThemeReader.readBackground(ThemeHarness.create({ "--nol-terminal-background": " #1f1f1f " }))).toBe("#1f1f1f");
    expect(TerminalThemeReader.readBackground(ThemeHarness.create({}))).toBe("rgba(0, 0, 0, 0)");
  });

  it("gives selected text the kit's terminal selection text color and the cursor accent Canvas in forced colors, and xterm every color there as the pane computes it", async () => {
    await ThemeHarness.forceColorsAsync();

    const appearance: TerminalAppearance = TerminalThemeReader.read(ThemeHarness.create({
      "background-color": "Canvas",
      "--nol-terminal-cursor": "CanvasText",
      "--nol-terminal-selection": "Highlight",
      "--nol-terminal-selection-foreground": " HighlightText ",
      "--nol-terminal-ansi-red": "CanvasText"
    }), 13);

    expect(appearance.theme).toMatchObject({
      cursor: ThemeHarness.computed("CanvasText"),
      cursorAccent: ThemeHarness.computed("Canvas"),
      selectionBackground: ThemeHarness.computed("Highlight"),
      selectionForeground: ThemeHarness.computed("HighlightText"),
      red: ThemeHarness.computed("CanvasText")
    });
    expect(Object.hasOwn(appearance.theme, "green")).toBe(false);
    expect(appearance.theme.selectionBackground).toMatch(/^rgba?\(/u);
    expect(Object.hasOwn(TerminalThemeReader.read(ThemeHarness.create({ "--nol-terminal-selection": "Highlight" }), 13).theme, "selectionForeground"))
      .toBe(false);
  });

  it("gives xterm an unfocused selection color in forced colors at 0.65 of the selection's opacity on a light palette, and at 0.7 of it on a dark one", async () => {
    await ThemeHarness.forceColorsAsync("light");

    const light: (string | undefined)[] = [
      ThemeHarness.inactive({ "color-scheme": "dark", "--nol-terminal-selection": "rgb(0 0 255 / 0.8)" }),
      ThemeHarness.inactive({ "--nol-terminal-selection": "color(display-p3 0 0 1)" })
    ];
    await ThemeHarness.forceColorsAsync("dark");
    const dark: string | undefined = ThemeHarness.inactive({ "--nol-terminal-selection": "rgb(0 0 255)" });

    expect([...light, dark]).toEqual(["rgba(0, 0, 255, 0.52)", "color(display-p3 0 0 1)", "rgba(0, 0, 255, 0.7)"]);
  });

  for (const { theme, canvas, highlight, isDark } of [
    new ContrastCase("Aquatic", "rgb(32, 32, 32)", "rgb(142, 227, 240)", true),
    new ContrastCase("Desert", "rgb(255, 250, 239)", "rgb(144, 57, 9)", false),
    new ContrastCase("Dusk", "rgb(45, 50, 54)", "rgb(161, 191, 222)", true),
    new ContrastCase("Night sky", "rgb(0, 0, 0)", "rgb(214, 180, 253)", true)
  ])
    it(`keeps an unfocused selection's fill at 3:1 against Canvas in the ${theme} contrast theme`, async () => {
      await ThemeHarness.forceColorsAsync(isDark ? "dark" : "light");
      const base: number[] = (canvas.match(/\d+/gu) ?? []).map(Number);
      const [red, green, blue, alpha] = (ThemeHarness.inactive({ "--nol-terminal-selection": highlight })?.match(/[\d.]+/gu) ?? []).map(Number);
      const opacity: number = Math.round((alpha ?? 1) * 255) / 255;

      const fill: string = `rgb(${ThemeHarness.channel(base[0] ?? 0, red ?? 0, opacity)}, ${ThemeHarness.channel(base[1] ?? 0, green ?? 0, opacity)}, ${ThemeHarness.channel(base[2] ?? 0, blue ?? 0, opacity)})`;

      expect(Contrast.of(fill, canvas)).toBeGreaterThanOrEqual(3);
    });

  it("maps every ANSI color to its theme key, and selects in bright black without a selection or selected token", () => {
    const names: readonly string[] = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "bright-black", "bright-red", "bright-green",
      "bright-yellow", "bright-blue", "bright-magenta", "bright-cyan", "bright-white"];
    const values: readonly string[] = names.map((_, i) => `#0000${(i + 16).toString(16)}`);
    const theme: Readonly<Record<string, unknown>> = { ...TerminalThemeReader.read(ThemeHarness.create(Object.fromEntries(names.map((t, i) =>
      [`--nol-terminal-ansi-${t}`, values[i] ?? String.empty]))), 13).theme };

    expect([
      theme["black"], theme["red"], theme["green"], theme["yellow"], theme["blue"], theme["magenta"], theme["cyan"], theme["white"],
      theme["brightBlack"], theme["brightRed"], theme["brightGreen"], theme["brightYellow"], theme["brightBlue"], theme["brightMagenta"],
      theme["brightCyan"], theme["brightWhite"]
    ])
      .toEqual(values);
    expect(theme["selectionBackground"]).toBe("#000018");
  });

  it("colors each part of a typed command with its code token, and leaves a part whose token is unset or not a hex color", () => {
    const element: HTMLElement = ThemeHarness.create({
      "--nol-code-function": "#795E26",
      "--nol-error": "#A1260D",
      "--nol-code-keyword": " #0000ff ",
      "--nol-code-string": "#A31515",
      "--nol-code-type": "#247A93",
      "--nol-code-variable": "rgb(0, 16, 128)",
      "--nol-code-control": "#AF00DB",
      "--nol-code-comment": "#008000f0"
    });

    expect(TerminalThemeReader.readCommandColors(element))
      .toEqual(new CommandColors({ Command: "#795E26", NotFound: "#A1260D", Keyword: "#AF00DB", Option: "#0000ff", String: "#A31515", Path: "#247A93", Operator: "#AF00DB" }));
  });

  it("colors no part of a typed command in forced colors, where the kit colors no code", async () => {
    await ThemeHarness.forceColorsAsync();

    expect(TerminalThemeReader.readCommandColors(ThemeHarness.create({ "--nol-code-function": "#795E26" }))).toEqual(new CommandColors());
  });
});
