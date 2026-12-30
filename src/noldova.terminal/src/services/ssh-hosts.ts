/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { unwatchFile, watchFile } from "node:fs";

import type { IModuleLog } from "@noldova/desktop.runtime";

import type { IFileSystemReader } from "../interfaces/i-file-system-reader.ts";
import type { SshConfig } from "../models/ssh-config.ts";
import { Resources } from "../resources.ts";
import { FailureText } from "./failure-text.ts";
import { SshConfigReader } from "./ssh-config-reader.ts";

export class SshHosts {
  private readonly reader: SshConfigReader;
  private readonly log: IModuleLog;
  private readonly watched: Set<string> = new Set<string>();
  private listeners: (() => void)[] = [];
  private known: readonly string[] | null = null;
  private timer: NodeJS.Timeout | undefined = undefined;
  private isClosed: boolean = false;

  public constructor(fileSystem: IFileSystemReader, homeFolder: string, log: IModuleLog) {
    this.reader = new SshConfigReader(fileSystem, homeFolder);
    this.log = log;
  }

  public onChanged(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(t => t !== listener);
    };
  }

  public async readAsync(): Promise<readonly string[]> {
    const hosts: readonly string[] = await this.refreshAsync();
    this.settle(hosts);
    return hosts;
  }

  public close(): void {
    this.isClosed = true;
    this.listeners = [];
    clearTimeout(this.timer);
    this.watch([]);
  }

  private readonly onStat = (): void => {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.readAsync(), Resources.sshConfigSettleMilliseconds);
  };

  private async refreshAsync(): Promise<readonly string[]> {
    let config: SshConfig;
    try {
      config = await this.reader.readAsync();
    }
    catch (error: unknown) {
      this.log.write(Resources.formatSshConfigUnread(FailureText.read(error)));
      return [];
    }
    if (this.isClosed)
      return [];
    this.watch(this.listeners.length > 0 ? config.paths : []);
    return config.hosts;
  }

  private watch(paths: readonly string[]): void {
    for (const watched of [...this.watched].filter(t => !paths.includes(t))) {
      unwatchFile(watched, this.onStat);
      this.watched.delete(watched);
    }
    for (const added of paths.filter(t => !this.watched.has(t))) {
      watchFile(added, { interval: Resources.sshConfigPollMilliseconds, persistent: false }, this.onStat);
      this.watched.add(added);
    }
  }

  private settle(hosts: readonly string[]): void {
    const known: readonly string[] | null = this.known;
    this.known = hosts;
    if (Object.isNull(known) || known.length === hosts.length && known.every((t, index) => t === hosts[index]))
      return;
    for (const listener of this.listeners)
      listener();
  }
}
