/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { untracked } from "@angular/core";
import type { IWindowPartContext } from "@noldova/desktop.window";
import { TerminalNames } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { TerminalStart } from "./terminal-start.ts";

export class TerminalTabs {
  public static get kind(): string {
    return TerminalStart.opensAsDocuments ? Resources.sessionDocument : TerminalNames.sessionView;
  }

  public static open(context: IWindowPartContext, sessionId: string, title: string, icon: string, tabGroup: string | null, after: string | null = null,
    revealDock: boolean = true): void {
    if (TerminalStart.opensAsDocuments)
      context.openDocument(Resources.sessionDocument, sessionId, title, { imageGlyph: icon, ...(Object.isNull(after) ? {} : { after }) });
    else
      context.openView(TerminalNames.sessionView, sessionId, title, { icon, ...(Object.isNull(tabGroup) ? {} : { tabGroup }), ...(revealDock ? {} : { revealDock }) });
  }

  public static isOpen(context: IWindowPartContext, sessionId: string): boolean {
    return !Object.isNull(untracked(TerminalStart.opensAsDocuments
      ? context.documentGroupOf(Resources.sessionDocument, sessionId)
      : context.viewGroupOf(TerminalNames.sessionView, sessionId)));
  }

  public static update(context: IWindowPartContext, sessionId: string, title: string, icon?: string): void {
    if (TerminalStart.opensAsDocuments)
      context.updateDocument(Resources.sessionDocument, sessionId, { title, ...(Object.isUndefined(icon) ? {} : { imageGlyph: icon }) });
    else
      context.updateView(TerminalNames.sessionView, sessionId, { title, ...(Object.isUndefined(icon) ? {} : { icon }) });
  }

  public static close(context: IWindowPartContext, sessionId: string, keepPlace: boolean = true): void {
    if (TerminalStart.opensAsDocuments)
      context.forgetDocument(Resources.sessionDocument, sessionId);
    else
      context.closeView(TerminalNames.sessionView, sessionId, ...(keepPlace ? [] : [{ keepPlace }]));
  }
}
