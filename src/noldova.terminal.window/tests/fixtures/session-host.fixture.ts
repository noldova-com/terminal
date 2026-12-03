/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { Provider } from "@angular/core";
import type { DockSide } from "@noldova/desktop.window";
import { TerminalNames, TerminalResizeParams, TerminalRestartParams, type TerminalSize } from "@noldova/terminal.protocol";

import { TerminalSessionComponent } from "../../src/app/components/terminal-session/terminal-session.component.ts";
import type { ITerminalRestartTarget } from "../../src/app/interfaces/i-terminal-restart-target.ts";
import { TerminalTabKey } from "../../src/app/models/terminal-tab-key.ts";
import { TerminalRestartTargets } from "../../src/app/services/terminal-restart-targets.ts";
import { FakeRuntime } from "./fake-runtime.fixture.ts";
import { PaneHost } from "./pane-host.fixture.ts";

export class SessionHost {
  public static create(runtime: FakeRuntime = new FakeRuntime(), providers: readonly Provider[] = []): PaneHost<TerminalSessionComponent> {
    return new PaneHost(TerminalSessionComponent, true, { instance: "s1", title: "Terminal" }, runtime, providers);
  }

  public static restartsOf(host: PaneHost<TerminalSessionComponent>): readonly TerminalRestartParams[] {
    return host.runtime.context.sent(TerminalNames.restartMethod).map(t => TerminalRestartParams.fromJson(t));
  }

  public static tabMenuTarget(): ITerminalRestartTarget | undefined {
    return TerminalRestartTargets.find(TerminalTabKey.fromArguments({ tab: "view/terminal.session/s1" }));
  }

  public static dock(host: PaneHost<TerminalSessionComponent>, side: DockSide | null): void {
    host.runtime.context.dock.set(side);
  }

  public static lastSize(host: PaneHost<TerminalSessionComponent>): TerminalSize | undefined {
    const sent: unknown = host.runtime.context.sent(TerminalNames.resizeMethod).at(-1);
    return Object.isUndefined(sent) ? undefined : TerminalResizeParams.fromJson(sent).size;
  }
}
