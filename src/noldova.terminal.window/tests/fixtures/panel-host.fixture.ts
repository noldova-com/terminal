/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { TerminalNames, TerminalPaneReference } from "@noldova/terminal.protocol";

import type { TerminalPanelComponent } from "../../src/app/components/terminal-panel/terminal-panel.component.ts";
import type { ITerminalRestartTarget } from "../../src/app/interfaces/i-terminal-restart-target.ts";
import { TerminalTabKey } from "../../src/app/models/terminal-tab-key.ts";
import { TerminalRestartTargets } from "../../src/app/services/terminal-restart-targets.ts";
import { TerminalThemeReader } from "../../src/app/services/terminal-theme-reader.ts";
import type { PaneHost } from "./pane-host.fixture.ts";

export class PanelHost {
  public static attachedSessions(host: PaneHost<TerminalPanelComponent>): readonly string[] {
    return host.runtime.context.sent(TerminalNames.attachMethod).map(t => TerminalPaneReference.fromJson(t).sessionId);
  }

  public static tabMenuTarget(): ITerminalRestartTarget | undefined {
    return TerminalRestartTargets.find(TerminalTabKey.fromArguments({ tab: "view/terminal.panel" }));
  }

  public static backgrounds(host: PaneHost<TerminalPanelComponent>, pane: HTMLElement): readonly string[] {
    return [getComputedStyle(host.element).backgroundColor, getComputedStyle(pane).backgroundColor, TerminalThemeReader.readBackground(pane)];
  }
}
