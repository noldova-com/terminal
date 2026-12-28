/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../../resources.ts";
import { CommandTokenKind } from "../enums/command-token-kind.ts";
import { CommandColors } from "../models/command-colors.ts";
import { TerminalAppearance } from "../models/terminal-appearance.ts";
import type { AnsiKey } from "../types/ansi-key.ts";

export class TerminalThemeReader {
  public static read(element: HTMLElement, fontSize: number, isTranslucent: boolean = false): TerminalAppearance {
    const style: CSSStyleDeclaration = getComputedStyle(element);
    const isDark: boolean = style.colorScheme === Resources.darkScheme;
    const forced: boolean = matchMedia(Resources.forcedColorsQuery).matches;
    const colors: Partial<Record<AnsiKey, string>> = {};
    for (const color of Resources.ansiColors) {
      const value: string = TerminalThemeReader.readToken(style, Resources.colorTokenPrefix + color.name, String.empty);
      if (value.length > 0)
        colors[color.key] = TerminalThemeReader.system(element, forced, value);
    }
    const background: string = TerminalThemeReader.readBackground(element, isTranslucent);
    // In a see-through window the terminal's host paints the one background there is, so the terminal's own is clear and only tells xterm the color its text stands on.
    const shown: string = isTranslucent && !forced ? TerminalThemeReader.fade(background, 0) : background;
    const foreground: string = style.color;
    const selectedText: string = TerminalThemeReader.readToken(style, Resources.selectionForegroundToken, String.empty);
    const selected: string = TerminalThemeReader.readToken(style, Resources.selectionToken, TerminalThemeReader.readToken(style, Resources.selectedToken,
      TerminalThemeReader.readToken(style, Resources.colorTokenPrefix + Resources.brightBlackColor, String.empty)));
    const selection: string | null = selected.length > 0 ? TerminalThemeReader.system(element, forced, selected) : null;
    return new TerminalAppearance(
      {
        background: shown,
        foreground,
        cursor: TerminalThemeReader.system(element, forced,
          TerminalThemeReader.readToken(style, Resources.cursorToken, TerminalThemeReader.readToken(style, Resources.accentToken, foreground))),
        cursorAccent: forced ? background : isDark ? Resources.darkCursorAccent : Resources.lightCursorAccent,
        overviewRulerBorder: Resources.hiddenColor,
        scrollbarSliderBackground: Resources.hiddenColor,
        scrollbarSliderHoverBackground: Resources.hiddenColor,
        scrollbarSliderActiveBackground: Resources.hiddenColor,
        ...(Object.isNull(selection) ? {} : { selectionBackground: selection }),
        ...(forced && !Object.isNull(selection)
          ? { selectionInactiveBackground: TerminalThemeReader.fade(selection,
            matchMedia(Resources.darkPaletteQuery).matches ? Resources.darkInactiveSelectionOpacity : Resources.lightInactiveSelectionOpacity) }
          : {}),
        ...(selectedText.length > 0 ? { selectionForeground: TerminalThemeReader.system(element, forced, selectedText) } : {}),
        ...colors
      },
      TerminalThemeReader.readToken(style, Resources.fontFamilyToken, Resources.fontFamily),
      fontSize,
      TerminalThemeReader.readScrollbarSize(element));
  }

  public static readCommandColors(element: HTMLElement): CommandColors {
    if (matchMedia(Resources.forcedColorsQuery).matches)
      return new CommandColors();
    const style: CSSStyleDeclaration = getComputedStyle(element);
    const colors: Partial<Record<CommandTokenKind, string>> = {};
    for (const kind of Object.values(CommandTokenKind)) {
      const value: string = style.getPropertyValue(Resources.commandColorTokens[kind]).trim();
      if (Resources.hexColorPattern.test(value))
        colors[kind] = value;
    }
    return new CommandColors(colors);
  }

  public static readBackground(element: HTMLElement, isTranslucent: boolean = false): string {
    const style: CSSStyleDeclaration = getComputedStyle(element);
    const surface: string = isTranslucent ? TerminalThemeReader.readToken(style, Resources.viewSurfaceToken, String.empty) : String.empty;
    if (surface.length > 0) {
      const painted: string = TerminalThemeReader.compute(element, surface);
      // At opacity 0 the surface has lost its color and would count as black, but the text's colors still depend on it.
      const named: string = TerminalThemeReader.readToken(style, Resources.backgroundToken, String.empty);
      return Resources.unpaintedPattern.test(painted) && named.length > 0 ? TerminalThemeReader.fade(TerminalThemeReader.compute(element, named), 0) : painted;
    }
    for (let current: HTMLElement | null = element; !Object.isNull(current); current = current.parentElement) {
      const background: string = getComputedStyle(current).backgroundColor;
      if (!Resources.unpaintedPattern.test(background))
        return background;
    }
    return TerminalThemeReader.readToken(style, Resources.backgroundToken, style.backgroundColor);
  }

  private static system(element: HTMLElement, forced: boolean, value: string): string {
    return forced ? TerminalThemeReader.compute(element, value) : value;
  }

  private static compute(element: HTMLElement, value: string): string {
    const probe: HTMLElement = document.createElement(Resources.spanTag);
    probe.style.forcedColorAdjust = Resources.unforcedColorAdjust;
    probe.style.color = value;
    element.append(probe);
    const computed: string = getComputedStyle(probe).color;
    probe.remove();
    return computed;
  }

  private static readScrollbarSize(element: HTMLElement): number {
    const probe: HTMLElement = document.createElement(Resources.spanTag);
    probe.style.position = Resources.probePosition;
    probe.style.visibility = Resources.probeVisibility;
    probe.style.inlineSize = Resources.formatSizeVariable(Resources.scrollbarSizeToken);
    element.append(probe);
    const size: number = parseFloat(getComputedStyle(probe).inlineSize);
    probe.remove();
    return size;
  }

  private static fade(computed: string, share: number): string {
    const mixed: RegExpExecArray | null = Resources.mixedColorPattern.exec(computed);
    if (!Object.isNull(mixed)) {
      const [red, green, blue] = mixed.slice(1, 4).map(t => String(Math.round(Number(t) * Resources.fullColorChannel)));
      return Resources.formatRgba(red, green, blue, Number(mixed[4] ?? Resources.opaqueAlpha) * share);
    }
    const match: RegExpExecArray | null = Resources.computedColorPattern.exec(computed);
    return Object.isNull(match) ? computed : Resources.formatRgba(match[1], match[2], match[3], Number(match[4] ?? Resources.opaqueAlpha) * share);
  }

  private static readToken(style: CSSStyleDeclaration, name: string, fallback: string): string {
    const value: string = style.getPropertyValue(name).trim();
    return value.length > 0 ? value : fallback;
  }
}
