/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Terminal } from "@xterm/xterm";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { TerminalFindComponent } from "../../../../src/app/components/terminal-find/terminal-find.component.ts";
import { Resources } from "../../../../src/resources.ts";
import { PaneHost } from "../../../fixtures/pane-host.fixture.ts";
import { SpecWait } from "../../../fixtures/spec-wait.fixture.ts";

const WAIT: { readonly timeout: number } = { timeout: SpecWait.milliseconds };

describe("TerminalFindComponent", () => {
  let terminal: Terminal;
  let fixture: ComponentFixture<TerminalFindComponent>;
  let element: HTMLElement;
  let field: HTMLInputElement;
  let dismissals: number;

  const writeAsync = (text: string): Promise<void> => new Promise<void>(resolve => terminal.write(text, resolve));
  const readState = (): string => element.querySelector("[role=status]")?.textContent ?? String.empty;
  const readRow = (): number | undefined => terminal.getSelectionPosition()?.start.y;
  const waitForStateAsync = (state: string): Promise<void> => vi.waitFor(() => expect(readState()).toBe(state), WAIT);
  const press = (target: HTMLElement, key: string, options: KeyboardEventInit = {}): KeyboardEvent => {
    const event: KeyboardEvent = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
    target.dispatchEvent(event);
    return event;
  };
  const type = (text: string): void => {
    field.value = text;
    field.dispatchEvent(new Event("input"));
  };
  const button = (label: string): HTMLButtonElement => PaneHost.find(element, `button[aria-label="${label}"]`, HTMLButtonElement);

  beforeEach(async () => {
    const host: HTMLElement = document.body.appendChild(document.createElement("div"));
    terminal = new Terminal({ cols: 80, rows: 10, allowProposedApi: true });
    terminal.open(host);
    dismissals = 0;
    fixture = TestBed.createComponent(TerminalFindComponent);
    fixture.componentInstance.dismissed.subscribe(() => dismissals++);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    element = PaneHost.hostOf(fixture);
    field = PaneHost.find(element, "input", HTMLInputElement);
    onTestFinished(() => {
      fixture.destroy();
      terminal.dispose();
      host.remove();
    });
  });

  it("starts at the last match, goes up with Enter and down with Shift+Enter or its buttons, and around at each end", async () => {
    await writeAsync("word 1\r\nword 2\r\nword 3");
    fixture.componentInstance.open(terminal);
    const seen: (number | undefined)[] = [];

    expect([document.activeElement, readState()]).toEqual([field, String.empty]);
    type("word");
    await waitForStateAsync("3 of 3");
    seen.push(readRow());
    const entered: KeyboardEvent = press(field, "Enter");
    await waitForStateAsync("2 of 3");
    seen.push(readRow());
    button(Resources.findUpLabel).click();
    await waitForStateAsync("1 of 3");
    press(field, "Enter");
    await waitForStateAsync("3 of 3");
    press(field, "Enter", { shiftKey: true });
    await waitForStateAsync("1 of 3");
    button(Resources.findDownLabel).click();
    await waitForStateAsync("2 of 3");
    seen.push(readRow());

    expect([seen, entered.defaultPrevented]).toEqual([[2, 1, 1], true]);
  });

  it("tells upper from lower case only once asked to, and says when nothing matches", async () => {
    await writeAsync("Word\r\nword\r\nWORD");
    fixture.componentInstance.open(terminal);

    type("word");
    await waitForStateAsync("3 of 3");
    button(Resources.findCaseLabel).click();
    await waitForStateAsync("1 of 1");
    type("nothing like it");
    await waitForStateAsync("No matches");
    type(String.empty);
    await waitForStateAsync(String.empty);

    expect(terminal.hasSelection()).toBe(false);
  });

  it("looks for what is selected on one line, starts at it, and keeps its text when more lines are", async () => {
    await writeAsync("one two\r\none three");
    terminal.select(0, 0, 3);

    fixture.componentInstance.open(terminal);
    await waitForStateAsync("1 of 2");
    const first: string = field.value;
    terminal.selectAll();
    fixture.componentInstance.open(terminal);

    expect([first, field.value]).toEqual(["one", "one"]);
  });

  it("closes with Escape or its button, leaves Enter to a button that has the focus, and a key to the text an input method composes", () => {
    fixture.componentInstance.open(terminal);

    const composing: KeyboardEvent = press(field, "Escape", { isComposing: true });
    const letter: KeyboardEvent = press(field, "a");
    const onButton: KeyboardEvent = press(button(Resources.findCloseLabel), "Enter");
    const before: number = dismissals;
    const escaped: KeyboardEvent = press(button(Resources.findCloseLabel), "Escape");
    button(Resources.findCloseLabel).click();

    expect([composing, letter, onButton, escaped].map(t => t.defaultPrevented)).toEqual([false, false, false, true]);
    expect([before, dismissals]).toEqual([0, 2]);
  });

  it.each([["light", Resources.lightFindMatch], ["dark", Resources.darkFindMatch]])("marks the matches in the colors of the %s theme, and takes the marks with it", async (scheme, color) => {
    await writeAsync("word\r\nword");
    element.style.colorScheme = scheme;
    const register = vi.spyOn(terminal, "registerDecoration");
    const countLeft = (): number => register.mock.results.filter(t => t.type === "return" && t.value?.isDisposed === false).length;
    fixture.componentInstance.open(terminal);

    type("word");
    await waitForStateAsync("2 of 2");
    const colors: readonly (string | undefined)[] = register.mock.calls.map(t => t[0].backgroundColor);
    const left: number = countLeft();
    fixture.destroy();

    expect(colors).toContain(color);
    expect([left > 0, countLeft(), terminal.hasSelection()]).toEqual([true, 0, false]);
  });
});
