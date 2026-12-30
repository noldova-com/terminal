/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalCommandRecorded } from "@noldova/terminal.protocol";
import type { IBuffer, IBufferLine, IDecoration, IMarker, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";

export class CommandBadges {
  private readonly terminal: Terminal;
  private readonly open: (recorded: TerminalCommandRecorded) => void;
  private readonly shown: (recorded: TerminalCommandRecorded) => void;
  private readonly marks: Map<number, IMarker> = new Map<number, IMarker>();
  private readonly badges: Set<IDecoration> = new Set<IDecoration>();
  private readonly latest: Map<string, TerminalCommandRecorded> = new Map<string, TerminalCommandRecorded>();
  private readonly elements: Map<string, HTMLElement> = new Map<string, HTMLElement>();
  private readonly lines: Map<string, IMarker> = new Map<string, IMarker>();
  private readonly waiting: Map<number, TerminalCommandRecorded> = new Map<number, TerminalCommandRecorded>();
  private reached: number = -1;
  private focusing: string | null = null;

  public constructor(terminal: Terminal, open: (recorded: TerminalCommandRecorded) => void, shown: (recorded: TerminalCommandRecorded) => void) {
    this.terminal = terminal;
    this.open = open;
    this.shown = shown;
  }

  public mark(offset: number, rowsAbove: number | null = null): void {
    this.reached = Math.max(this.reached, offset);
    const buffer: IBuffer = this.terminal.buffer.active;
    const waiting: TerminalCommandRecorded | undefined = this.waiting.get(offset);
    for (const at of [...this.waiting.keys()].filter(t => t <= offset))
      this.waiting.delete(at);
    if (buffer.type === Resources.alternateBuffer)
      return;
    this.marks.get(offset)?.dispose();
    this.marks.set(offset, this.terminal.registerMarker(Object.isNull(rowsAbove) ? CommandBadges.firstRowOf(buffer) : -rowsAbove));
    for (const [at, marker] of this.marks) {
      if (this.marks.size <= Resources.maximumCommandMarks)
        break;
      marker.dispose();
      this.marks.delete(at);
    }
    if (!Object.isUndefined(waiting))
      this.show(waiting);
  }

  public show(recorded: TerminalCommandRecorded): void {
    if (this.latest.has(recorded.entryId)) {
      this.latest.set(recorded.entryId, recorded);
      const element: HTMLElement | undefined = this.elements.get(recorded.entryId);
      if (!Object.isUndefined(element)) {
        element.replaceChildren();
        this.fill(element, recorded.entryId);
      }
      this.shown(recorded);
      return;
    }
    if (recorded.offset > this.reached) {
      this.waiting.set(recorded.offset, recorded);
      for (const at of [...this.waiting.keys()].slice(0, -Resources.maximumCommandMarks))
        this.waiting.delete(at);
      return;
    }
    const marker: IMarker | undefined = this.marks.get(recorded.offset);
    for (const [at, other] of this.marks)
      if (at <= recorded.offset) {
        this.marks.delete(at);
        if (other !== marker)
          other.dispose();
      }
    if (Object.isUndefined(marker))
      return;
    const isIncomplete: boolean = CommandBadges.isIncomplete(recorded);
    const badge: IDecoration | undefined = (recorded.changeCount === 0 && !isIncomplete) || marker.isDisposed ? undefined
      : this.terminal.registerDecoration({ marker, anchor: Resources.changesMarkAnchor, x: 0, width: 1, layer: Resources.changesMarkLayer });
    if (Object.isUndefined(badge)) {
      marker.dispose();
      return;
    }
    this.badges.add(badge);
    this.latest.set(recorded.entryId, recorded);
    this.lines.set(recorded.entryId, marker);
    this.shown(recorded);
    badge.onDispose(() => {
      this.badges.delete(badge);
      this.latest.delete(recorded.entryId);
      this.elements.delete(recorded.entryId);
      this.lines.delete(recorded.entryId);
      marker.dispose();
    });
    badge.onRender(t => {
      this.elements.set(recorded.entryId, t);
      this.fill(t, recorded.entryId);
      if (this.focusing === recorded.entryId && CommandBadges.focus(t))
        this.focusing = null;
    });
  }

  public newest(): TerminalCommandRecorded | null {
    return [...this.latest.values()].at(-1) ?? null;
  }

  public focusNewest(): boolean {
    const newest: [string, IMarker] | undefined = [...this.lines].at(-1);
    if (Object.isUndefined(newest))
      return false;
    this.focusEntry(...newest);
    return true;
  }

  public clear(): void {
    for (const marker of this.marks.values())
      marker.dispose();
    this.marks.clear();
    this.waiting.clear();
    this.reached = -1;
    for (const badge of [...this.badges])
      badge.dispose();
  }

  private fill(element: HTMLElement, entryId: string): void {
    const recorded: TerminalCommandRecorded | undefined = this.latest.get(entryId);
    if (element.childElementCount > 0 || Object.isUndefined(recorded))
      return;
    const isIncomplete: boolean = CommandBadges.isIncomplete(recorded);
    const text: string = recorded.isUndone ? Resources.formatFilesUndone(recorded.changeCount) : Resources.formatFilesChanged(recorded.changeCount, isIncomplete);
    element.classList.add(Resources.changesMarkClass);
    element.classList.toggle(Resources.changesMarkIncompleteClass, isIncomplete);
    const button: HTMLButtonElement = document.createElement(Resources.buttonTag);
    button.type = Resources.buttonTag;
    button.classList.add(Resources.symbolClass);
    button.textContent = isIncomplete ? Resources.changesIncompleteIcon : Resources.changesIcon;
    button.setAttribute(Resources.titleAttribute, text);
    button.setAttribute(Resources.ariaLabelAttribute, text);
    button.addEventListener(Resources.mouseDownEvent, t => t.stopPropagation());
    button.addEventListener(Resources.clickEvent, () => {
      const latest: TerminalCommandRecorded | undefined = this.latest.get(entryId);
      if (!Object.isUndefined(latest))
        this.open(latest);
    });
    button.addEventListener(Resources.keyDownEvent, t => this.move(t, entryId));
    element.replaceChildren(button);
  }

  private move(event: KeyboardEvent, entryId: string): void {
    const entries: readonly [string, IMarker][] = [...this.lines];
    const index: number = entries.findIndex(([id]) => id === entryId);
    const next: [string, IMarker] | undefined = event.key === Resources.olderBadgeKey ? entries[index - 1]
      : event.key === Resources.newerBadgeKey ? entries[index + 1] : undefined;
    if (event.key === Resources.leaveBadgeKey)
      this.terminal.focus();
    else if (!Object.isUndefined(next))
      this.focusEntry(...next);
    else
      return;
    event.preventDefault();
  }

  private focusEntry(entryId: string, marker: IMarker): void {
    const line: number = marker.line;
    const buffer: IBuffer = this.terminal.buffer.active;
    if (line < buffer.viewportY || line >= buffer.viewportY + this.terminal.rows)
      this.terminal.scrollToLine(Math.max(0, line - this.terminal.rows + 1));
    const element: HTMLElement | undefined = this.elements.get(entryId);
    this.focusing = !Object.isUndefined(element) && CommandBadges.focus(element) ? null : entryId;
  }

  private static focus(element: HTMLElement): boolean {
    element.querySelector<HTMLButtonElement>(Resources.buttonTag)?.focus();
    return document.activeElement?.parentElement === element;
  }

  private static isIncomplete(recorded: TerminalCommandRecorded): boolean {
    return Resources.isIncomplete(recorded.changeCount, recorded.reasons);
  }

  private static firstRowOf(buffer: IBuffer): number {
    let row: number = buffer.baseY + buffer.cursorY;
    let offset: number = 0;
    if (buffer.cursorX === 0 && row > 0) {
      row--;
      offset--;
    }
    for (let line: IBufferLine | undefined = buffer.getLine(row); row > 0 && line?.isWrapped === true; line = buffer.getLine(row)) {
      row--;
      offset--;
    }
    return offset;
  }
}
