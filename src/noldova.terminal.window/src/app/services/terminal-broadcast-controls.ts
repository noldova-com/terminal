/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { signal, type WritableSignal } from "@angular/core";
import { JsonReader, type JsonObject, type JsonValue } from "@noldova/context.json";
import { MenuRowContribution, StatusBarItemContribution, StatusBarItemState, StatusBarSide, type StatusBarItem, TopBarActionContribution, TopBarActionState, TopBarSide, type IWindowPartContext, type TopBarAction } from "@noldova/desktop.window";

import { Resources } from "../../resources.ts";
import { BroadcastScope } from "../enums/broadcast-scope.ts";
import type { BroadcastNote } from "../models/broadcast-note.ts";
import { TerminalBroadcast } from "./terminal-broadcast.ts";

export class TerminalBroadcastControls {
  private readonly broadcast: TerminalBroadcast;
  private readonly scope: WritableSignal<BroadcastScope>;
  private readonly action: TopBarAction;
  /** The note's place: it covers no text, and no terminal moves for it. */
  private readonly note: StatusBarItem;
  private readonly stopListening: () => void;
  private readonly stopRows: () => void;
  private readonly stopScope: () => void;

  private constructor(context: IWindowPartContext, broadcast: TerminalBroadcast) {
    this.broadcast = broadcast;
    this.scope = signal<BroadcastScope>(TerminalBroadcastControls.scopeOf(context.readSetting(Resources.broadcastScopeSetting)));
    this.action = context.registerTopBarAction(new TopBarActionContribution(Resources.broadcastTopBarAction, this.stateOf(), TopBarSide.Start));
    this.note = context.registerStatusBarItem(new StatusBarItemContribution(Resources.broadcastNoteItem, StatusBarSide.Left, this.noteState()));
    this.stopRows = context.provideMenuGroup(Resources.broadcastRowsGroup, t => this.rows(t));
    this.stopScope = context.onSettingChanged(Resources.broadcastScopeSetting, t => {
      const scope: BroadcastScope = TerminalBroadcastControls.scopeOf(t);
      if (scope === this.scope())
        return;
      this.scope.set(scope);
      this.broadcast.stop();
      this.refresh();
    });
    this.stopListening = broadcast.onChange(() => this.refresh());
  }

  public static register(context: IWindowPartContext, broadcast: TerminalBroadcast): TerminalBroadcastControls {
    return new TerminalBroadcastControls(context, broadcast);
  }

  public get isPerGroup(): boolean {
    return this.scope() === BroadcastScope.Group;
  }

  public toggleGroup(commandArguments: JsonValue): void {
    const group: string | null = TerminalBroadcastControls.groupIn(commandArguments);
    if (!this.isPerGroup || Object.isNull(group))
      return;
    if (this.broadcast.isGroupSharing(group))
      this.broadcast.stopGroup(group);
    else
      this.broadcast.toggleGroup(group);
  }

  public canToggleGroup(commandArguments: JsonValue): boolean {
    const group: string | null = TerminalBroadcastControls.groupIn(commandArguments);
    return this.isPerGroup && !Object.isNull(group) && (this.broadcast.isGroupSharing(group) || this.broadcast.countIn(group) > 1);
  }

  public isGroupOn(commandArguments: JsonValue): boolean {
    const group: string | null = TerminalBroadcastControls.groupIn(commandArguments);
    return this.isPerGroup && !Object.isNull(group) && this.broadcast.isGroupSharing(group);
  }

  public end(): void {
    this.stopListening();
    this.stopRows();
    this.stopScope();
  }

  private static scopeOf(value: JsonValue | undefined): BroadcastScope {
    return value === BroadcastScope.All ? BroadcastScope.All : BroadcastScope.Group;
  }

  private static groupIn(value: JsonValue): string | null {
    if (!Object.isObject(value) || Array.isArray(value))
      return null;
    const reader: JsonReader = JsonReader.fromValue(value);
    const group: JsonValue = reader.hasField(Resources.tabGroupArgument) ? reader.readValue(Resources.tabGroupArgument) : null;
    return Object.isString(group) && group.length > 0 ? group : null;
  }

  private rows(menu: JsonObject): readonly MenuRowContribution[] {
    const group: string | null = TerminalBroadcastControls.groupIn(menu);
    if (!this.isPerGroup || Object.isNull(group))
      return [];
    return this.broadcast.isGroupSharing(group)
      ? [new MenuRowContribution(Resources.broadcastGroupCommand, {}, this.broadcast.isGroupOn(group) ? Resources.broadcastGroupStopLabel : Resources.broadcastTopBarStopTitle, Resources.broadcastStopIcon)]
      : [new MenuRowContribution(Resources.broadcastGroupCommand, {}, Resources.broadcastGroupLabel, Resources.broadcastIcon)];
  }

  private refresh(): void {
    this.action.update(this.stateOf());
    this.note.update(this.noteState());
  }

  private noteState(): StatusBarItemState {
    const note: BroadcastNote | null = this.broadcast.note();
    return new StatusBarItemState(note?.text ?? Resources.broadcastTopBarTitle, { icon: Resources.broadcastIcon, tooltip: note?.tooltip ?? Resources.broadcastTopBarTitle, isHidden: Object.isNull(note) });
  }

  private stateOf(): TopBarActionState {
    const isHidden: boolean = this.scope() !== BroadcastScope.All;
    return this.broadcast.isOn
      ? new TopBarActionState(this.broadcast.isHeld ? Resources.broadcastHeldIcon : Resources.broadcastStopIcon,
        this.broadcast.isHeld ? Resources.broadcastHeldTitle : Resources.broadcastTopBarStopTitle, Resources.broadcastStopCommand, { isHidden })
      : new TopBarActionState(Resources.broadcastIcon, Resources.broadcastTopBarTitle, Resources.broadcastAllCommand, { isHidden });
  }
}
