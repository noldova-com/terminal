/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from "vitest";

import { AppStatus } from "../models/app-status.ts";

class StatusText {
  public static of(state: string, window: string): string {
    return `{"build":{"productVersion":"0.0.9"},"modules":[{"id":"other","state":"Failed"},{"id":"terminal","state":"${state}"}],"work":[],"window":${window}}`;
  }
}

describe("AppStatus", () => {
  it("reads the module's state and the window's title, and counts the app started once the module is active and the window painted", () => {
    const painted: AppStatus | null = AppStatus.read(StatusText.of("Active", `{"title":"PowerShell — Noldova Terminal","isVisible":true,"isPainted":true}`), "terminal");
    const unpainted: AppStatus | null = AppStatus.read(StatusText.of("Active", `{"title":"Noldova Terminal","isVisible":true,"isPainted":false}`), "terminal");
    const windowless: AppStatus | null = AppStatus.read(StatusText.of("Active", "null"), "terminal");

    expect([painted, unpainted, windowless].map(t => [t?.moduleState, t?.windowTitle, t?.isStarted, t?.hasFailed])).toEqual([
      ["Active", "PowerShell — Noldova Terminal", true, false], ["Active", "Noldova Terminal", false, false], ["Active", null, false, false]
    ]);
  });

  it("counts a module that failed, is blocked, off or unavailable as failed, and one the status doesn't list as neither", () => {
    const states: readonly string[] = ["Failed", "Blocked", "Off", "Unavailable", "Active"];

    const read: readonly (boolean | undefined)[] = states.map(t => AppStatus.read(StatusText.of(t, "null"), "terminal")?.hasFailed);
    const unlisted: AppStatus | null = AppStatus.read(StatusText.of("Active", "null"), "missing");

    expect([read, unlisted?.moduleState, unlisted?.hasFailed, unlisted?.isStarted]).toEqual([[true, true, true, true, false], null, false, false]);
  });

  it("reads nothing from text that isn't a status, such as the answer while no runtime runs", () => {
    const answers: readonly (AppStatus | null)[] = [`{"code":"NoRuntime","message":"No runtime is running."}`, "starting", "[]", `{"modules":{}}`]
      .map(t => AppStatus.read(t, "terminal"));

    expect(answers).toEqual([null, null, null, null]);
  });
});
