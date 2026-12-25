/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { signal, type WritableSignal } from "@angular/core";
import { TerminalSize } from "@noldova/terminal.protocol";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PaneFitter } from "../../../src/app/services/pane-fitter.ts";
import { SizedPane } from "../../../src/app/services/sized-pane.ts";

class SizedHarness {
  public readonly host: HTMLElement = document.createElement("div");
  public readonly field: HTMLInputElement = document.createElement("input");
  public readonly terminal: Terminal = new Terminal({ cols: 80, rows: 24 });
  public readonly fitter: PaneFitter = new PaneFitter(this.terminal, new FitAddon(), () => undefined, () => true, () => null, () => true);
  public readonly shown: WritableSignal<boolean> = signal<boolean>(true);
  public readonly pane: SizedPane = new SizedPane(this.host, this.terminal, this.shown, () => this.fitter);

  public constructor() {
    this.host.append(this.field);
    document.body.append(this.host);
  }

  public dispose(): void {
    this.fitter.dispose();
    this.terminal.dispose();
    this.host.remove();
  }
}

describe("SizedPane", () => {
  let harness: SizedHarness;

  beforeEach(() => {
    harness = new SizedHarness();
  });

  afterEach(() => {
    harness.dispose();
    vi.restoreAllMocks();
  });

  it("says whether the pane is shown and whether the focus is inside it", () => {
    const before: readonly boolean[] = [harness.pane.isShown(), harness.pane.hasFocus()];
    harness.shown.set(false);
    harness.field.focus();

    expect([before, [harness.pane.isShown(), harness.pane.hasFocus()]]).toEqual([[true, false], [false, true]]);
  });

  it("takes another pane's size when it follows, and asks for its own when it leads", () => {
    const requested = vi.spyOn(harness.fitter, "request").mockImplementation(() => undefined);
    harness.pane.follow(new TerminalSize(100, 30));
    const followed: readonly number[] = [harness.terminal.cols, harness.terminal.rows, requested.mock.calls.length];
    harness.pane.lead();

    expect([followed, requested.mock.calls.length]).toEqual([[100, 30, 0], 1]);
  });
});
