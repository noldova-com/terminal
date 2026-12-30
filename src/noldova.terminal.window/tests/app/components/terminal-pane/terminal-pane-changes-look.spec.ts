/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TestBed } from "@angular/core/testing";
import { TerminalChangeDiff, TerminalChangedPath, TerminalCommandChanges, TerminalInputEdge, TerminalInputMark, TerminalNames, TerminalPathChange, TerminalPathGroup, TerminalResizeParams, type TerminalSize } from "@noldova/terminal.protocol";
import { AppearanceService, ModePreference, Typography } from "@noldova/ui.components.angular";
import { AppearanceFixture, KitStylesheetFixture } from "@noldova/ui.components.angular/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { TerminalPanelComponent } from "../../../../src/app/components/terminal-panel/terminal-panel.component.ts";
import { Resources } from "../../../../src/resources.ts";
import { DrawnWait } from "../../../../tests/fixtures/drawn-wait.fixture.ts";
import { PaneHost } from "../../../../tests/fixtures/pane-host.fixture.ts";
import { Rem } from "../../../../tests/fixtures/rem.fixture.ts";

class ChangesLook {
  public static host: PaneHost<TerminalPanelComponent> | null = null;

  public static close(): void {
    ChangesLook.host?.fixture.destroy();
    ChangesLook.host = null;
  }

  public static paneOf(shown: PaneHost<TerminalPanelComponent>): HTMLElement {
    return shown.element.querySelector<HTMLElement>("nol-terminal-pane") ?? shown.element;
  }
  public static sizeOf(shown: PaneHost<TerminalPanelComponent>): TerminalSize {
    const sent: unknown = shown.runtime.context.sent(TerminalNames.resizeMethod).at(-1);
    if (Object.isUndefined(sent))
      throw new Error("The pane has sent no size yet.");
    return TerminalResizeParams.fromJson(sent).size;
  }
  public static badgeOf(shown: PaneHost<TerminalPanelComponent>): HTMLButtonElement | null {
    return shown.element.querySelector<HTMLButtonElement>(`.${Resources.changesMarkClass} > button`);
  }
  public static rgbOf(color: string): string {
    const probe: HTMLElement = document.createElement("span");
    probe.style.color = color;
    document.body.append(probe);
    const value: string = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }
  public static accentOf(shown: PaneHost<TerminalPanelComponent>): string {
    const accent: string = getComputedStyle(ChangesLook.paneOf(shown)).getPropertyValue("--nol-accent").trim();
    expect(accent).not.toBe("");
    return ChangesLook.rgbOf(accent);
  }
  public static async openAsync(mode: ModePreference, command: string = "make", inlineSize: string = "40rem", isUndoable: boolean = true,
    changeCount: number = 2, reasons: readonly string[] = []): Promise<PaneHost<TerminalPanelComponent>> {
    await KitStylesheetFixture.ensureAsync();
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    ChangesLook.host = shown;
    shown.element.style.inlineSize = inlineSize;
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    const appearance: AppearanceService = TestBed.inject(AppearanceService);
    appearance.setModePreference(mode);
    appearance.setTypography(new Typography());
    TestBed.tick();
    await shown.attachedAsync();
    await vi.waitFor(() => expect(ChangesLook.sizeOf(shown).columns).toBeGreaterThan(0), { timeout: DrawnWait.milliseconds });
    const typed: string = `$ ${command}\r\n`;
    shown.runtime.output("mine", 0, typed, [new TerminalInputMark(2, TerminalInputEdge.Start), new TerminalInputMark(typed.length, TerminalInputEdge.End)]);
    shown.runtime.output("mine", typed.length, "built\r\n$ ", [new TerminalInputMark(typed.length + 7, TerminalInputEdge.End),
      new TerminalInputMark(typed.length + 9, TerminalInputEdge.Start)]);
    shown.runtime.record("mine", typed.length, changeCount, "e1", isUndoable, reasons);
    await vi.waitFor(() => expect(ChangesLook.badgeOf(shown)).not.toBeNull(), { timeout: DrawnWait.milliseconds });
    return shown;
  }

  public static async openByKeyAsync(shown: PaneHost<TerminalPanelComponent>): Promise<Element> {
    shown.textarea.focus();
    await userEvent.keyboard(PaneHost.isMac ? "{Meta>}z{/Meta}" : "{Control>}z{/Control}");
    return PaneHost.untilAsync(document.body, "nol-terminal-command-changes");
  }

  public static closeOf(dialog: Element): HTMLButtonElement | undefined {
    return [...dialog.querySelectorAll("button")].find(t => t.getAttribute("aria-label") === "Close");
  }

  public static ringOf(element: Element | null): string[] {
    if (Object.isNull(element))
      return [];
    const style: CSSStyleDeclaration = getComputedStyle(element);
    return [style.outlineStyle, style.boxShadow];
  }

  public static expectInRoom(shown: PaneHost<TerminalPanelComponent>, count: number): void {
    const button: HTMLButtonElement | null = ChangesLook.badgeOf(shown);
    expect([button?.textContent, button?.title]).toEqual([Resources.changesIcon, Resources.formatFilesChanged(count)]);
    if (Object.isNull(button))
      return;
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const pane: DOMRect = ChangesLook.paneOf(shown).getBoundingClientRect();
    const size: TerminalSize = ChangesLook.sizeOf(shown);
    const cellWidth: number = screen.width / size.columns;
    const cellHeight: number = screen.height / size.rows;
    const face: DOMRect = button.getBoundingClientRect();
    expect(Rem.of(face.left - screen.right)).toBeCloseTo(0.25, 2);
    expect(Rem.of(face.width - Resources.changesMarkColumns * cellWidth)).toBeCloseTo(0, 2);
    expect(Rem.of(pane.right - face.right)).toBeGreaterThanOrEqual(0.75 - 0.01);
    expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
    expect(Rem.of(face.top + face.height / 2 - (screen.top + cellHeight / 2))).toBeCloseTo(0, 2);
    expect(getComputedStyle(button).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  }
}

describe("TerminalPaneComponent's mark of the files a command changed", () => {
  const modes: readonly ModePreference[] = [ModePreference.Light, ModePreference.Dark];
  afterEach(() => {
    ChangesLook.close();
    document.querySelectorAll("nol-terminal-command-changes").forEach(t => t.closest(".cdk-overlay-pane")?.remove());
    AppearanceFixture.reset();
  });

  it.each(modes)("draws its icon in the two columns reserved past the text's last column on the command's first row, never over text and on no background, with the count of files in its tooltip, in the theme's accent color, in %s mode", async mode => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(mode);
    const button: HTMLButtonElement | null = ChangesLook.badgeOf(shown);

    ChangesLook.expectInRoom(shown, 2);
    expect(getComputedStyle(button ?? ChangesLook.paneOf(shown)).color).toBe(ChangesLook.accentOf(shown));
  });

  it.each(modes)("draws the mark of a list that may be incomplete in the theme's accent color too, told apart by its icon, in %s mode", async mode => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(mode, "make", "40rem", false, 2, [Resources.folderTooLargeReason]);
    const button: HTMLButtonElement | null = ChangesLook.badgeOf(shown);

    expect([button?.textContent, getComputedStyle(button ?? ChangesLook.paneOf(shown)).color]).toEqual([Resources.changesIncompleteIcon, ChangesLook.accentOf(shown)]);
  });

  it("keeps it on the first row of a command long enough to wrap, whose text wraps before the mark's room", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(ModePreference.Light, `echo ${"x".repeat(150)}`);

    ChangesLook.expectInRoom(shown, 2);
  });

  it("keeps it in the room of a narrow split, with a large count in its tooltip", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(ModePreference.Dark, `cp ${"y".repeat(30)}`, "12rem", true, 12_345);

    ChangesLook.expectInRoom(shown, 12_345);
    expect(ChangesLook.sizeOf(shown).columns).toBeLessThan(25);
  });

  it("opens the command's changed files with their diffs in a large dialog when the badge is clicked", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(ModePreference.Light);
    shown.runtime.context.handlers.set(TerminalNames.commandChangesMethod, async () => new TerminalCommandChanges("e1", "/work", [
      new TerminalChangedPath("/work/a.txt", TerminalPathChange.Modified), new TerminalChangedPath("/work/b.txt", TerminalPathChange.Created)
    ], 0, new TerminalPathGroup(1, "/work/b.txt")).toJson());
    shown.runtime.context.handlers.set(TerminalNames.changeDiffMethod, async () => new TerminalChangeDiff("a\n", "b\n", false, false).toJson());

    ChangesLook.badgeOf(shown)?.click();

    const dialog: Element = await PaneHost.untilAsync(document.body, "nol-terminal-command-changes");
    await vi.waitFor(() => expect(dialog.querySelectorAll("nol-diff-view [role='group']").length).toBeGreaterThan(0), { timeout: DrawnWait.milliseconds });
    expect(dialog.querySelector("h2, [role='heading']")?.textContent?.trim()).toBe(Resources.changesTitle);
    expect(dialog.textContent).toContain("a.txt");
    expect(dialog.textContent).toContain("b.txt");
    expect(dialog.textContent).not.toContain("/work/a.txt");
    const folder: HTMLElement | null = dialog.querySelector<HTMLElement>(".nol-terminal-command-changes-folder");
    const list: HTMLElement | null = dialog.querySelector<HTMLElement>("nol-diff-view");
    expect([folder?.textContent, folder?.title]).toEqual(["/work", "/work"]);
    if (Object.isNull(folder) || Object.isNull(list))
      return;
    const text: Range = document.createRange();
    text.selectNodeContents(folder);
    const box: DOMRect = folder.getBoundingClientRect();
    expect(Rem.of(text.getBoundingClientRect().left - box.left)).toBeCloseTo(1, 2);
    const note: HTMLElement | null = dialog.querySelector<HTMLElement>(".nol-terminal-command-changes-note");
    expect(note?.textContent).toBe(Resources.formatTooLargeNote(1, "b.txt"));
    if (Object.isNull(note))
      return;
    const noteText: Range = document.createRange();
    noteText.selectNodeContents(note);
    expect(Rem.of(noteText.getBoundingClientRect().left - box.left)).toBeCloseTo(1, 2);
    expect(Rem.of(note.getBoundingClientRect().top - box.bottom)).toBeCloseTo(0, 2);
    const detail: HTMLElement | null = dialog.querySelector<HTMLElement>(".nol-terminal-command-changes-ask-detail");
    expect(detail?.textContent).toBe(Resources.undoAskDetail);
    expect(Rem.of(list.getBoundingClientRect().top - (detail?.getBoundingClientRect().bottom ?? 0))).toBeCloseTo(0, 2);
    expect(Rem.of(box.width)).toBeCloseTo(Rem.of(list.getBoundingClientRect().width), 2);
  });

  it.each(modes)("puts Undo these changes in the dialog's actions, below the diffs and inset by the dialog's padding, in %s mode", async mode => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(mode);
    shown.runtime.context.handlers.set(TerminalNames.commandChangesMethod, async () => new TerminalCommandChanges("e1", "/work", [
      new TerminalChangedPath("/work/a.txt", TerminalPathChange.Modified), new TerminalChangedPath("/work/b.txt", TerminalPathChange.Created)
    ], 0).toJson());
    shown.runtime.context.handlers.set(TerminalNames.changeDiffMethod, async () => new TerminalChangeDiff("a\n", "b\n", false, false).toJson());

    ChangesLook.badgeOf(shown)?.click();

    const dialog: Element = await PaneHost.untilAsync(document.body, "nol-terminal-command-changes");
    await vi.waitFor(() => expect(dialog.querySelector(".nol-terminal-command-changes-undo")).not.toBeNull(), { timeout: DrawnWait.milliseconds });
    const undo: HTMLElement | null = dialog.querySelector<HTMLElement>(".nol-terminal-command-changes-undo");
    const surface: HTMLElement | null = dialog.querySelector<HTMLElement>("nol-dialog");
    const list: HTMLElement | null = dialog.querySelector<HTMLElement>("nol-diff-view");
    expect([Object.isNull(undo), Object.isNull(surface), Object.isNull(list)]).toEqual([false, false, false]);
    if (Object.isNull(undo) || Object.isNull(surface) || Object.isNull(list))
      return;
    const face: DOMRect = undo.getBoundingClientRect();
    const box: DOMRect = surface.getBoundingClientRect();
    const border: CSSStyleDeclaration = getComputedStyle(surface);
    expect(Rem.of(box.right - Number.parseFloat(border.borderRightWidth) - face.right)).toBeCloseTo(1.25, 2);
    expect(Rem.of(face.top - list.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(1.25 - 0.01);
    expect(Rem.of(box.bottom - Number.parseFloat(border.borderBottomWidth) - face.bottom)).toBeGreaterThanOrEqual(0.5 - 0.01);
    expect(undo.scrollWidth).toBeLessThanOrEqual(undo.clientWidth);
  });

  it.each(modes)("gives the focus to the first changed file when the dialog opens, in %s mode", async mode => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(mode, "make", "40rem", false);
    shown.runtime.context.handlers.set(TerminalNames.commandChangesMethod, async () => new TerminalCommandChanges("e1", "/work", [
      new TerminalChangedPath("/work/a.txt", TerminalPathChange.Modified), new TerminalChangedPath("/work/b.txt", TerminalPathChange.Created)
    ], 0).toJson());
    shown.runtime.context.handlers.set(TerminalNames.changeDiffMethod, async () => new TerminalChangeDiff("a\n", "b\n", false, false).toJson());

    const dialog: Element = await ChangesLook.openByKeyAsync(shown);
    await vi.waitFor(() => expect(dialog.querySelectorAll(Resources.diffFileSelector)).toHaveLength(2), { timeout: DrawnWait.milliseconds });
    const files: Element[] = [...dialog.querySelectorAll(Resources.diffFileSelector)];

    await vi.waitFor(() => expect(document.activeElement).toBe(files[0]), { timeout: DrawnWait.milliseconds });
    expect(files[0]?.textContent).toContain("a.txt");
  });

  it.each([
    [Resources.eventsLostReason, ModePreference.Light, false],
    [Resources.snapshotNotReadyReason, ModePreference.Dark, false],
    [Resources.elevatedReason, ModePreference.Dark, false]
  ])("focuses the dialog's panel with no ring and no frame when it lists no file (%s), lists no changes only when it knows, and Tab reaches Close and Escape on the panel closes it", async (reason, mode, isKnown) => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(mode, "make", "40rem", false, 0, [reason]);
    shown.runtime.context.handlers.set(TerminalNames.commandChangesMethod, async () => new TerminalCommandChanges("e1", "/work", [], 0).toJson());

    const dialog: Element = await ChangesLook.openByKeyAsync(shown);
    const panel: HTMLElement | null = dialog.querySelector<HTMLElement>(".nol-terminal-command-changes");
    await vi.waitFor(() => expect(dialog.querySelector(".nol-terminal-command-changes-note")).not.toBeNull(), { timeout: DrawnWait.milliseconds });
    await vi.waitFor(() => expect(document.activeElement).toBe(panel), { timeout: DrawnWait.milliseconds });
    const frame: Element | null = dialog.closest(".cdk-dialog-container");
    expect([ChangesLook.ringOf(panel), frame?.matches(":focus-visible"), ChangesLook.ringOf(frame)[0]]).toEqual([["none", "none"], false, "none"]);
    expect(Object.isNull(dialog.querySelector("nol-diff-view"))).toBe(!isKnown);
    const close: HTMLButtonElement | undefined = ChangesLook.closeOf(dialog);
    for (let tabs: number = 0; tabs < 5 && document.activeElement !== close; tabs++)
      await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(close);
    panel?.focus();
    await userEvent.keyboard("{Escape}");

    await vi.waitFor(() => expect(dialog.isConnected).toBe(false), { timeout: DrawnWait.milliseconds });
  });

  it("closes the dialog when the person dismisses it, and logs changes it could not read", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await ChangesLook.openAsync(ModePreference.Light);
    shown.runtime.context.handlers.set(TerminalNames.commandChangesMethod, async () => {
      throw new Error("gone");
    });

    ChangesLook.badgeOf(shown)?.click();
    const dialog: Element = await PaneHost.untilAsync(document.body, "nol-terminal-command-changes");
    await vi.waitFor(() => expect(shown.runtime.context.logs).toContain(Resources.formatChangesFailed(new Error("gone"))), { timeout: DrawnWait.milliseconds });
    const close: HTMLButtonElement | undefined = [...dialog.querySelectorAll("button")].find(t => t.getAttribute("aria-label") === "Close");
    expect(close).toBeDefined();
    close?.click();

    await vi.waitFor(() => expect(dialog.isConnected).toBe(false), { timeout: DrawnWait.milliseconds });
  });
});
