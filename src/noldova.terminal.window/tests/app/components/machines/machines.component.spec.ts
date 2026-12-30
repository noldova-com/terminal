/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type ComponentFixture, TestBed } from "@angular/core/testing";
import { TerminalNames, TerminalShell, TerminalShellKind, TerminalShells } from "@noldova/terminal.protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MachinesComponent } from "../../../../src/app/components/machines/machines.component.ts";
import { type Machine, Machines } from "../../../../src/app/services/machines.ts";
import { FakeRuntime } from "../../../fixtures/fake-runtime.fixture.ts";
import { SpecWait } from "../../../fixtures/spec-wait.fixture.ts";

describe("MachinesComponent", () => {
  let fixture: ComponentFixture<MachinesComponent> | null = null;

  afterEach(() => fixture?.destroy());

  async function showAsync(saved: readonly Machine[], hosts: readonly string[], sections: { readonly shells: boolean; readonly machines: boolean } = { shells: true, machines: true },
    runtime: FakeRuntime = new FakeRuntime()): Promise<HTMLElement> {
    const shells: readonly TerminalShell[] = [new TerminalShell("zsh", "zsh", TerminalShellKind.Zsh, true), ...hosts.map(t => new TerminalShell(`ssh-${t}`, t, TerminalShellKind.Ssh, false))];
    runtime.context.handlers.set(TerminalNames.shellsMethod, async () => new TerminalShells(shells).toJson());
    runtime.context.handlers.set("terminal.machineList", async () => ({ machines: saved, sections }));
    runtime.context.handlers.set("terminal.machineSection", async () => null);
    Machines.serve(runtime.context);
    fixture = TestBed.createComponent(MachinesComponent);
    const element: HTMLElement = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => {
      fixture?.detectChanges();
      expect(element.querySelector(".row")).not.toBeNull();
    }, { timeout: SpecWait.milliseconds });
    return element;
  }

  const machine = (id: string, name: string, address: string, port: number | null = null): Machine => ({ id, name, address, port });
  const rowsOf = (element: HTMLElement): readonly (string | null)[] =>
    [...[...element.querySelectorAll(".rows")].at(-1)?.querySelectorAll(".row .name") ?? []].map(t => t.textContent);

  it("lists the saved machines first and then those of the SSH settings, each once", async () => {
    const element: HTMLElement = await showAsync([machine("1", "Backup", "192.0.2.8"), machine("2", "Build", "build-1", 22)], ["build-1", "build-2"]);

    expect(rowsOf(element)).toEqual(["Backup", "Build", "build-2"]);
    expect([...element.querySelectorAll("nol-section-header")].map(t => t.querySelector(".nol-section-header-label")?.textContent?.trim())).toEqual(["Shells", "Machines"]);
  });

  it("opens and closes a list by its heading and keeps that, with the shells open and the machines closed at first", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    const element: HTMLElement = await showAsync([machine("1", "Backup", "192.0.2.8")], ["build-2"], { shells: true, machines: false }, runtime);
    const states = (): readonly (string | null)[] => [...element.querySelectorAll("[aria-expanded]")].map(t => t.getAttribute("aria-expanded"));
    const closed: readonly unknown[] = [states(), rowsOf(element), element.querySelector("[aria-label='Save a machine']") !== null];

    for (const heading of element.querySelectorAll<HTMLElement>("[aria-expanded]"))
      heading.click();
    fixture?.detectChanges();

    expect(closed).toEqual([["true", "false"], [], true]);
    expect([states(), rowsOf(element), element.querySelectorAll(".row").length]).toEqual([["false", "true"], ["Backup", "build-2"], 2]);
    expect(runtime.context.sent("terminal.machineSection")).toEqual([{ name: "shells", isOpen: false }, { name: "machines", isOpen: true }]);
    expect([...element.querySelectorAll("[aria-expanded]")].every(t => element.querySelector(`#${t.getAttribute("aria-controls")}`) !== null)).toBe(true);
  });

  it("shows only the title and its button when there is no machine", async () => {
    const element: HTMLElement = await showAsync([], []);

    expect(rowsOf(element)).toEqual([]);
    expect(element.querySelector("p")).toBeNull();
    expect(element.querySelector("[aria-label='Save a machine']")).not.toBeNull();
  });
});
