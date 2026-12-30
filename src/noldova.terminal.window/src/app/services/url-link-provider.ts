/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IBuffer, IBufferCell, IBufferCellPosition, IBufferLine, ILink, ILinkProvider, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import { LinkCell } from "../models/link-cell.ts";
import { BufferRows } from "./buffer-rows.ts";

export class UrlLinkProvider implements ILinkProvider {
  private readonly terminal: Terminal;
  private readonly activate: (event: MouseEvent, url: string) => void;
  private readonly hover: (url: string | null) => void;

  public constructor(terminal: Terminal, activate: (event: MouseEvent, url: string) => void, hover: (url: string | null) => void) {
    this.terminal = terminal;
    this.activate = activate;
    this.hover = hover;
  }

  public provideLinks(bufferLineNumber: number, callback: (links: ILink[] | undefined) => void): void {
    const buffer: IBuffer = this.terminal.buffer.active;
    const row: number = bufferLineNumber - 1;
    let first: number = row;
    while (first > 0 && buffer.getLine(first)?.isWrapped === true && (row - first + 1) * this.terminal.cols < Resources.maximumLinkLength)
      first--;
    const text: string = [...UrlLinkProvider.cells(buffer, first)].map(t => t.text).join(String.empty);
    const matches: Iterator<RegExpExecArray> = text.matchAll(Resources.plainLinkPattern);
    const links: ILink[] = [];
    let match: IteratorResult<RegExpExecArray> = matches.next();
    let start: IBufferCellPosition = { x: 1, y: bufferLineNumber };
    let url: string = String.empty;
    let lastOffset: number | null = null;
    let offset: number = 0;
    for (const { start: cellStart, end: cellEnd } of UrlLinkProvider.cells(buffer, first)) {
      if (match.done === true)
        break;
      if (offset === match.value.index) {
        start = cellStart;
        url = UrlLinkProvider.trimEnd(match.value[0]);
        lastOffset = offset + url.length - 1;
      }
      if (offset === lastOffset) {
        if (start.y <= bufferLineNumber && cellEnd.y >= bufferLineNumber)
          links.push(this.toLink(url, start, cellEnd));
        match = matches.next();
      }
      offset++;
    }
    callback(links.length > 0 ? links : undefined);
  }

  private static trimEnd(text: string): string {
    const expected: string[] = [];
    let end: number = 0;
    for (let index: number = 0; index < text.length; index++) {
      const character: string = text.charAt(index);
      const opening: number = Resources.linkOpeners.indexOf(character);
      if (opening >= 0)
        expected.push(Resources.linkClosers.charAt(opening));
      else if (character === expected.at(-1))
        expected.pop();
      else if (Resources.linkClosers.includes(character) || Resources.linkPunctuation.includes(character))
        continue;
      end = index + 1;
    }
    return text.slice(0, end);
  }

  private static *cells(buffer: IBuffer, first: number): Generator<LinkCell> {
    const cell: IBufferCell = buffer.getNullCell();
    let length: number = 0;
    for (let y: number = first; length < Resources.linkScanLength; y++) {
      const line: IBufferLine | undefined = BufferRows.lineAt(buffer, y);
      if (Object.isUndefined(line) || y > first && !line.isWrapped)
        return;
      for (let x: number = 0; x < line.length; x++) {
        line.getCell(x, cell);
        const width: number = cell.getWidth();
        const chars: string = cell.getChars() === String.empty ? Resources.emptyCellText : cell.getChars();
        if (width > 0)
          for (const unit of chars.split(String.empty)) {
            length++;
            yield new LinkCell(unit, { x: x + 1, y: y + 1 }, { x: x + width, y: y + 1 });
          }
      }
    }
  }

  private toLink(text: string, start: IBufferCellPosition, end: IBufferCellPosition): ILink {
    return {
      range: { start, end },
      text,
      activate: (event, url) => this.activate(event, url),
      hover: (_event, url) => this.hover(url),
      leave: () => this.hover(null)
    };
  }
}
