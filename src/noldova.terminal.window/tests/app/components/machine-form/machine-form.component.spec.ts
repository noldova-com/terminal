/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { DialogRef } from "@angular/cdk/dialog";
import { ApplicationRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { DialogService } from "@noldova/ui.components.angular";
import { describe, expect, it, onTestFinished } from "vitest";

import { MachineFormComponent, type MachineDraft } from "../../../../src/app/components/machine-form/machine-form.component.ts";

const DRAFT: MachineDraft = { name: "Shop", address: "shop.example.com", port: "", userName: "anna" };

const SIGN_IN: string = "The user name is stored encrypted. Sign in with a key, or type the password in the terminal when the machine asks for it.";

async function openAsync(): Promise<readonly [form: HTMLElement, component: MachineFormComponent]> {
  const dialog: DialogRef<unknown, MachineFormComponent> = TestBed.inject(DialogService).open(MachineFormComponent, "input");
  onTestFinished(() => dialog.close());
  dialog.componentInstance?.start(DRAFT, true, [], false, null);
  await TestBed.inject(ApplicationRef).whenStable();
  const form: HTMLElement | null = document.querySelector("#nol-terminal-machine");
  if (Object.isNull(form) || Object.isNull(dialog.componentInstance))
    throw new Error("The form isn't shown.");
  return [form, dialog.componentInstance];
}

function labelsOf(form: HTMLElement): readonly string[] {
  return [...form.querySelectorAll("label")].map(t => t.textContent);
}

function textAround(form: HTMLElement): string {
  return [...form.parentElement!.querySelectorAll("p")].map(t => t.textContent).join(" ");
}

function expectRows(form: HTMLElement): void {
  const labels: readonly DOMRect[] = [...form.querySelectorAll("label")].map(t => t.getBoundingClientRect());
  const fields: readonly DOMRect[] = [...form.querySelectorAll<HTMLElement>("input")].map(t => t.getBoundingClientRect());
  expect(fields.length).toBe(labels.length);
  expect(new Set(labels.map(t => t.left)).size).toBe(1);
  expect(new Set(fields.map(t => t.left)).size).toBe(1);
  expect(new Set(fields.map(t => t.right)).size).toBe(1);
  labels.forEach((label, index) => {
    const field: DOMRect = fields[index]!;
    expect(field.left).toBeGreaterThan(label.right);
    expect(Math.abs((label.top + label.bottom) / 2 - (field.top + field.bottom) / 2)).toBeLessThanOrEqual(1);
    expect(index === 0 || field.top >= fields[index - 1]!.bottom).toBe(true);
  });
}

describe("MachineFormComponent", () => {
  it("asks for no password, and says how to sign in", async () => {
    const [form] = await openAsync();

    expect(labelsOf(form)).toEqual(["Name", "Address", "Port", "User name"]);
    expect(form.querySelector("input[type=password]")).toBeNull();
    expectRows(form);
    expect(textAround(form)).toBe(SIGN_IN);
  });
});
