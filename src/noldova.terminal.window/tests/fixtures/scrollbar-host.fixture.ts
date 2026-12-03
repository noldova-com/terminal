/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Terminal } from "@xterm/xterm";
import { expect, vi } from "vitest";

import { PaneScrollbar } from "../../src/app/services/pane-scrollbar.ts";
import { SpecWait } from "./spec-wait.fixture.ts";

export class ScrollbarHost {
  public static readonly frameRounds: number = 10;
  public readonly bar: HTMLElement;
  public readonly terminal: Terminal;
  public readonly scrollbar: PaneScrollbar;
  private readonly host: HTMLElement;
  private readonly frames: FrameRequestCallback[] = [];

  public constructor() {
    this.host = document.body.appendChild(document.createElement("div"));
    this.bar = this.host.appendChild(document.createElement("div"));
    this.bar.tabIndex = -1;
    this.bar.style.cssText = "block-size: 200px; inline-size: 12px; overflow-x: hidden; overflow-y: auto";
    const screen: HTMLElement = this.host.appendChild(document.createElement("div"));
    this.terminal = new Terminal({ cols: 20, rows: 5, fontSize: 16, fontFamily: "monospace" });
    this.terminal.open(screen);
    this.scrollbar = new PaneScrollbar(this.terminal, this.bar);
  }

  public writeAsync(data: string): Promise<void> {
    return new Promise<void>(resolve => this.terminal.write(data, resolve));
  }

  public scrolledAsync(): Promise<unknown> {
    return new Promise<unknown>(resolve => this.bar.addEventListener("scroll", resolve, { once: true }));
  }

  public rangeOf(): number {
    return this.bar.scrollHeight;
  }

  public settledAsync(): Promise<void> {
    return vi.waitFor(() => {
      const row: number = this.bar.clientHeight / this.terminal.rows;
      expect([Math.abs(this.rangeOf() - row * this.terminal.buffer.active.length) < 1, Math.round(this.bar.scrollTop / row)])
        .toEqual([true, this.terminal.buffer.active.viewportY]);
    }, { timeout: SpecWait.milliseconds });
  }

  public async linesAsync(count: number): Promise<void> {
    await this.writeAsync(Array.from({ length: count }, (_, i) => `line ${i}`).join("\r\n"));
    await this.settledAsync();
  }

  public holdFrames(): void {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => this.frames.push(callback));
  }

  public runFrames(): number {
    for (let round: number = 0; round < ScrollbarHost.frameRounds && this.frames.length > 0; round++)
      for (const frame of this.frames.splice(0))
        frame(performance.now());
    return this.frames.length;
  }

  public countReads(): () => number {
    const height: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
    let reads: number = 0;
    Object.defineProperty(this.bar, "clientHeight", { configurable: true, get: (): number => {
      reads++;
      return Number(height?.get?.call(this.bar));
    } });
    return () => reads;
  }

  public dispose(): void {
    this.scrollbar.dispose();
    this.terminal.dispose();
    this.host.remove();
  }
}
