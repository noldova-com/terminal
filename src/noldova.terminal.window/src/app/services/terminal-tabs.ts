/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IWindowPartContext } from "@noldova/desktop.window";
import { TerminalNames } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import { TerminalTabRecord } from "../models/terminal-tab-record.ts";

export class TerminalTabs {
  private static readonly records: WeakMap<IWindowPartContext, TerminalTabRecord> = new WeakMap<IWindowPartContext, TerminalTabRecord>();

  /** Fixes for a whole activation, whose context this is, whether its terminals' tabs are documents. */
  public static start(context: IWindowPartContext, areDocuments: boolean): TerminalTabRecord {
    const record: TerminalTabRecord = new TerminalTabRecord(areDocuments);
    TerminalTabs.records.set(context, record);
    return record;
  }

  public static areDocuments(context: IWindowPartContext): boolean {
    return TerminalTabs.records.get(context)?.areDocuments ?? false;
  }

  public static kindOf(context: IWindowPartContext): string {
    return TerminalTabs.areDocuments(context) ? Resources.sessionDocument : TerminalNames.sessionView;
  }

  public static open(context: IWindowPartContext, sessionId: string, title: string, icon: string, tabGroup: string | null, after: string | null = null,
    revealDock: boolean = true): void {
    TerminalTabs.records.get(context)?.add(sessionId);
    if (TerminalTabs.areDocuments(context))
      context.openDocument(Resources.sessionDocument, sessionId, title, { imageGlyph: icon, ...(Object.isNull(after) ? {} : { after }) });
    else
      context.openView(TerminalNames.sessionView, sessionId, title, { icon, ...(Object.isNull(tabGroup) ? {} : { tabGroup }), ...(revealDock ? {} : { revealDock }) });
  }

  public static update(context: IWindowPartContext, sessionId: string, title: string, icon?: string): void {
    if (TerminalTabs.areDocuments(context))
      context.updateDocument(Resources.sessionDocument, sessionId, { title, ...(Object.isUndefined(icon) ? {} : { imageGlyph: icon }) });
    else
      context.updateView(TerminalNames.sessionView, sessionId, { title, ...(Object.isUndefined(icon) ? {} : { icon }) });
  }

  public static close(context: IWindowPartContext, sessionId: string, keepPlace: boolean = true): void {
    TerminalTabs.records.get(context)?.remove(sessionId);
    if (TerminalTabs.areDocuments(context))
      context.forgetDocument(Resources.sessionDocument, sessionId);
    else
      context.closeView(TerminalNames.sessionView, sessionId, ...(keepPlace ? [] : [{ keepPlace }]));
  }

  /** Hides the dock a terminal's tab is in; a document is in none. */
  public static hideDock(context: IWindowPartContext, sessionId: string): void {
    if (!TerminalTabs.areDocuments(context))
      context.hideViewDock(TerminalNames.sessionView, sessionId);
  }
}
