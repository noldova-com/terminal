/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { userInfo } from "node:os";
import path from "node:path";

import type { ICommandRunner } from "../interfaces/i-command-runner.ts";

/** A terminal's process and the shell it opened with. */
export type OpenedTerminal = { readonly sessionId: string; readonly shellId: string; readonly pid: number | null };
/** The ssh command line that runs in a terminal now; null when none does, or this system can't tell. */
export type ConnectedTerminal = { readonly sessionId: string; readonly shellId: string; readonly line: string | null };
/** What ssh's own settings say of a machine; null for what they leave as it is without them. */
export type MachineSettings = { readonly hostName: string | null; readonly port: number | null; readonly userName: string | null };

type RunningProcess = { readonly pid: number; readonly parent: number; readonly state: string; readonly args: string };

/** Which machine each terminal is signed in to, read from the programs that run in it. */
export class ConnectedMachines {
  private static readonly processLine: RegExp = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/u;
  private static readonly ownSsh: ReadonlySet<string> = new Set<string>(["git", "rsync", "scp", "sftp", "ssh"]);
  private static readonly timeout: number = 5_000;
  private readonly runner: ICommandRunner;
  private readonly platform: string;

  public constructor(runner: ICommandRunner, platform: string) {
    this.runner = runner;
    this.platform = platform;
  }

  public async readAsync(terminals: readonly OpenedTerminal[]): Promise<readonly ConnectedTerminal[]> {
    const processes: readonly RunningProcess[] = this.platform === "win32" || terminals.length === 0 ? [] : await this.listAsync();
    return terminals.map(({ sessionId, shellId, pid }) => ({ sessionId, shellId, line: Object.isNull(pid) ? null : ConnectedMachines.findSsh(processes, pid) }));
  }

  /** Asks ssh itself, which alone knows how its settings files add up. */
  public async readSettingsAsync(sshFile: string, address: string): Promise<MachineSettings> {
    const values: Map<string, string> = new Map<string, string>();
    for (const line of (await this.runner.runAsync(sshFile, ["-G", "--", address], ConnectedMachines.timeout)).split(/\r?\n/u)) {
      const at: number = line.indexOf(" ");
      if (at > 0 && !values.has(line.slice(0, at)))
        values.set(line.slice(0, at), line.slice(at + 1).trim());
    }
    const hostName: string | undefined = values.get("hostname");
    const port: number = Number(values.get("port"));
    const userName: string | undefined = values.get("user");
    return {
      hostName: Object.isUndefined(hostName) || hostName.toLowerCase() === address.toLowerCase() ? null : hostName,
      port: Number.isInteger(port) && port > 0 && port !== 22 ? port : null,
      userName: Object.isUndefined(userName) || userName === "" || userName === userInfo().username ? null : userName
    };
  }

  private async listAsync(): Promise<readonly RunningProcess[]> {
    const text: string = await this.runner.runAsync("/bin/ps", ["-ww", "-U", String(userInfo().uid), "-o", "pid=,ppid=,stat=,args="], ConnectedMachines.timeout);
    return text.split("\n").flatMap(t => {
      const [, pid, parent, state, args] = ConnectedMachines.processLine.exec(t) ?? [];
      return Object.isUndefined(args) ? [] : [{ pid: Number(pid), parent: Number(parent), state: state!, args }];
    });
  }

  /** The first ssh in the foreground under this process, but not one another program started for its own work. */
  private static findSsh(processes: readonly RunningProcess[], pid: number): string | null {
    let level: readonly RunningProcess[] = processes.filter(t => t.pid === pid);
    while (level.length > 0) {
      const ssh: RunningProcess | undefined = level.find(t => ConnectedMachines.programOf(t) === "ssh" && t.state.includes("+"));
      if (!Object.isUndefined(ssh))
        return ssh.args;
      const parents: ReadonlySet<number> = new Set<number>(level.filter(t => !ConnectedMachines.ownSsh.has(ConnectedMachines.programOf(t))).map(t => t.pid));
      level = processes.filter(t => parents.has(t.parent) && t.pid !== t.parent);
    }
    return null;
  }

  private static programOf(process: RunningProcess): string {
    return path.posix.basename(process.args.split(" ", 1)[0]!);
  }
}
