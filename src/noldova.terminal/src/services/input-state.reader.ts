/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { execFile } from "node:child_process";

import { InputState } from "../enums/input-state.ts";
import { TerminalInputState } from "../models/terminal-input-state.ts";

/** What to read of a terminal: its shell's process, and whether it looks like a program there asks for a secret. */
export type InputStateQuestion = { readonly pid: number | null; readonly looksHidden: boolean; readonly isSsh: boolean };

type Process = { readonly pid: string; readonly parent: string; readonly isInFront: boolean; readonly tty: string; readonly name: string };
type Modes = { readonly echoes: boolean; readonly readsLines: boolean; readonly takesSignals: boolean };

/**
 * Reads from the system whether terminals wait for hidden input: such a program turns off its tty's echo and still reads whole lines, while a shell's own line
 * editor reads key by key. It asks anew each time and never remembers an answer, since a prompt can open at any moment. Windows has no such state to read from
 * outside, so there only the prompt's words tell, and ssh can't be told apart from others.
 */
export class InputStateReader {
  private static readonly milliseconds: number = 1_000;
  /** How often a terminal is read while no program is in front, as in the moment a shell hands it to a command or takes it back. */
  private static readonly tries: number = 5;
  private static readonly maximumBytes: number = 8 * 1024 * 1024;
  private static readonly ttyName: RegExp = /^(?:ttys?\w+|pts\/\d+)$/u;
  private static readonly ssh: string = "ssh";
  /** These ask for a password themselves, and may then run their command on a tty of its own. */
  private static readonly elevators: ReadonlySet<string> = new Set<string>(["sudo", "doas", "su"]);
  private static readonly fields: string = "pid=,ppid=,stat=,tty=,ucomm=";
  private static readonly modesScript: string = "for tty; do echo \"tty $tty\"; stty -a < \"/dev/$tty\"; done 2>/dev/null; exit 0";

  private readonly platform: NodeJS.Platform;
  /** The tty of each shell read before. It counts only while the shell is still seen there. */
  private readonly known: Map<number, string> = new Map<number, string>();
  private readonly runAsync: (file: string, args: readonly string[]) => Promise<string>;

  public constructor(platform: NodeJS.Platform, runAsync: (file: string, args: readonly string[]) => Promise<string> = InputStateReader.executeAsync) {
    this.platform = platform;
    this.runAsync = runAsync;
  }

  public async readAsync(questions: readonly InputStateQuestion[]): Promise<readonly TerminalInputState[]> {
    if (this.platform === "win32")
      return questions.map(t => new TerminalInputState(t.looksHidden ? InputState.Hidden : InputState.Open, t.isSsh));
    try {
      const read: (TerminalInputState | null)[] = [...await this.readTtysAsync(questions)];
      for (let tries: number = 1; read.includes(null) && tries < InputStateReader.tries; tries++) {
        // Only these: what was read of the others stands.
        const left: readonly number[] = read.flatMap((t, i) => Object.isNull(t) ? [i] : []);
        const again: readonly (TerminalInputState | null)[] = await this.readTtysAsync(questions.filter((_, i) => left.includes(i)));
        for (const [place, index] of left.entries())
          read[index] = again[place] ?? null;
      }
      return read.map(t => t ?? new TerminalInputState(InputState.Unknown));
    }
    catch {
      return questions.map(() => new TerminalInputState(InputState.Unknown));
    }
  }

  /** null for a terminal in which no program was in front when it was read. */
  private async readTtysAsync(questions: readonly InputStateQuestion[]): Promise<readonly (TerminalInputState | null)[]> {
    const pids: readonly number[] = questions.map(t => t.pid).filter(t => !Object.isNull(t));
    if (pids.length === 0)
      return questions.map(() => new TerminalInputState(InputState.Unknown));
    // Its own copy, since other terminals are read at the same time.
    let places: ReadonlyMap<number, string> = new Map<number, string>([...this.known].filter(([pid]) => pids.includes(pid)));
    let processes: readonly Process[] = await this.listOnAsync(places);
    const isSeen = (pid: number): boolean => processes.some(t => t.pid === String(pid) && t.tty === places.get(pid));
    if (!pids.every(isSeen)) {
      places = new Map<number, string>((await this.listAsync(["-p", pids.join(",")])).filter(t => InputStateReader.ttyName.test(t.tty)).map(t => [Number(t.pid), t.tty]));
      for (const pid of pids)
        this.known.delete(pid);
      for (const [pid, tty] of places)
        this.known.set(pid, tty);
      processes = await this.listOnAsync(places);
    }
    const ttyOf: ReadonlyMap<number, string> = new Map<number, string>([...places].filter(([pid]) => isSeen(pid)));
    const ttys: ReadonlySet<string> = new Set<string>(ttyOf.values());
    if (ttys.size === 0)
      return questions.map(() => new TerminalInputState(InputState.Unknown));
    if (processes.some(t => t.isInFront && InputStateReader.elevators.has(t.name)))
      processes = await this.listAsync(["-ax"]);
    const inner: readonly string[] = processes.filter(t => InputStateReader.elevators.has(t.name) && ttys.has(t.tty))
      .flatMap(t => InputStateReader.below(t, processes)).map(t => t.tty).filter(t => InputStateReader.ttyName.test(t));
    // The modes come last, so nothing read before them is newer.
    const modes: ReadonlyMap<string, Modes> = await this.readModesAsync([...new Set<string>([...ttys, ...inner])]);
    return questions.map(t => {
      const tty: string | undefined = Object.isNull(t.pid) ? undefined : ttyOf.get(t.pid);
      return Object.isUndefined(tty) ? new TerminalInputState(InputState.Unknown) : InputStateReader.stateOf(tty, processes, modes, t.looksHidden);
    });
  }

  private async listOnAsync(places: ReadonlyMap<number, string>): Promise<readonly Process[]> {
    return places.size === 0 ? [] : this.listAsync(["-t", [...new Set<string>(places.values())].join(",")]);
  }

  private async listAsync(which: readonly string[]): Promise<readonly Process[]> {
    const lines: readonly string[] = (await this.runAsync("ps", [...which, "-o", InputStateReader.fields])).split("\n");
    return lines.flatMap(t => {
      const [, pid, parent, stat, tty, name] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+?)\s*$/u.exec(t) ?? [];
      return Object.isUndefined(pid) || Object.isUndefined(parent) || Object.isUndefined(stat) || Object.isUndefined(tty) || Object.isUndefined(name) ? []
        : [{ pid, parent, isInFront: stat.includes("+"), tty, name }];
    });
  }

  private async readModesAsync(ttys: readonly string[]): Promise<ReadonlyMap<string, Modes>> {
    const text: string = await this.runAsync("/bin/sh", ["-c", InputStateReader.modesScript, "sh", ...ttys]);
    const modes: Map<string, Modes> = new Map<string, Modes>();
    for (const part of text.split(/^tty /mu).slice(1)) {
      const words: ReadonlySet<string> = new Set<string>(part.split(/[\s;]+/u));
      const read: (name: string) => boolean | null = t => words.has(t) ? true : words.has(`-${t}`) ? false : null;
      const [echoes, readsLines, takesSignals] = [read("echo"), read("icanon"), read("isig")];
      if (!Object.isNull(echoes) && !Object.isNull(readsLines) && !Object.isNull(takesSignals))
        modes.set(part.slice(0, part.indexOf("\n")), { echoes, readsLines, takesSignals });
    }
    return modes;
  }

  private static stateOf(tty: string, processes: readonly Process[], modes: ReadonlyMap<string, Modes>, looksHidden: boolean): TerminalInputState | null {
    const mode: Modes | undefined = modes.get(tty);
    const front: readonly Process[] = processes.filter(t => t.tty === tty && t.isInFront);
    if (Object.isUndefined(mode))
      return new TerminalInputState(InputState.Unknown);
    const isSsh: boolean = front.some(t => t.name === InputStateReader.ssh);
    // Before all else: no later look may take it back.
    if (!mode.echoes && mode.readsLines || front.length === 0 && looksHidden)
      return new TerminalInputState(InputState.Hidden, isSsh);
    if (front.length === 0)
      return null;
    // ssh takes every key as it is, Ctrl+C too, only once the session on the other computer has begun.
    if (isSsh)
      return new TerminalInputState(mode.readsLines || mode.takesSignals ? InputState.SigningIn : looksHidden ? InputState.Hidden : InputState.Open, true);
    if (!mode.echoes && front.every(t => InputStateReader.elevators.has(t.name))) {
      const below: readonly Process[] = front.flatMap(t => InputStateReader.below(t, processes)).filter(t => !front.includes(t));
      // It draws stars for a password: nothing runs under it yet.
      if (below.length === 0)
        return new TerminalInputState(InputState.Hidden);
      const inner: string | undefined = below.map(t => t.tty).find(t => t !== tty && modes.has(t));
      if (!Object.isUndefined(inner))
        return InputStateReader.stateOf(inner, processes.filter(t => t.tty !== tty), modes, looksHidden);
    }
    return new TerminalInputState(looksHidden ? InputState.Hidden : InputState.Open);
  }

  /** Every process that this one started, and those started by them. */
  private static below(process: Process, processes: readonly Process[]): readonly Process[] {
    const found: Process[] = [];
    let level: readonly Process[] = [process];
    while (level.length > 0) {
      level = processes.filter(t => level.some(u => u.pid === t.parent) && !found.includes(t));
      found.push(...level);
    }
    return found;
  }

  private static executeAsync(file: string, args: readonly string[]): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      execFile(file, args, { timeout: InputStateReader.milliseconds, maxBuffer: InputStateReader.maximumBytes, env: { PATH: "/usr/bin:/bin", LC_ALL: "C" } }, (error, output) => {
        // ps ends with 1 when one of the processes asked for is gone, and still lists the others.
        if (Object.isNull(error) || error.code === 1)
          resolve(output);
        else
          reject(error);
      });
    });
  }
}
