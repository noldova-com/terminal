/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import { signal, type Signal, type WritableSignal } from "@angular/core";
import { describe, expect, it, onTestFinished } from "vitest";

import { TerminalShownTabs } from "../../../src/app/services/terminal-shown-tabs.ts";

describe("TerminalShownTabs", () => {
  it("follows the shown signal of a session's tab, false before one is added and after it is removed", () => {
    onTestFinished(() => TerminalShownTabs.forget("s1"));
    const shown: Signal<boolean> = TerminalShownTabs.of("s1");
    const page: WritableSignal<boolean> = signal<boolean>(true);
    const seen: boolean[] = [shown()];

    const remove: () => void = TerminalShownTabs.add("s1", page);
    seen.push(shown());
    page.set(false);
    seen.push(shown());
    page.set(true);
    seen.push(shown());
    remove();
    seen.push(shown());

    expect(seen).toEqual([false, true, false, true, false]);
  });

  it("keeps a newer tab's signal when an older one of the same session is removed", () => {
    onTestFinished(() => TerminalShownTabs.forget("s1"));
    const removeOlder: () => void = TerminalShownTabs.add("s1", signal<boolean>(false));
    TerminalShownTabs.add("s1", signal<boolean>(true));

    removeOlder();

    expect(TerminalShownTabs.of("s1")()).toBe(true);
  });

  it("starts a forgotten session over, so a signal read before is not followed by a later tab", () => {
    const before: Signal<boolean> = TerminalShownTabs.of("s1");
    TerminalShownTabs.forget("s1");
    onTestFinished(() => TerminalShownTabs.forget("s1"));

    TerminalShownTabs.add("s1", signal<boolean>(true));

    expect([before(), TerminalShownTabs.of("s1")()]).toEqual([false, true]);
  });
});
