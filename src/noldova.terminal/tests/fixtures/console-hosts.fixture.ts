/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { win32 } from "node:path";

import type { IWindowsProcessApi } from "@noldova/desktop.runtime";

export class ConsoleHosts {
  private static readonly NAMES: readonly string[] = ["openconsole.exe", "conhost.exe"];
  private static readonly QUERY_LIMITED_INFORMATION: number = 0x1000;

  public static list(api: IWindowsProcessApi, parent: number): readonly number[] {
    return ConsoleHosts.childrenOf(api, parent).filter(t => ConsoleHosts.isHost(api, parent, t));
  }

  private static childrenOf(api: IWindowsProcessApi, parent: number): readonly number[] {
    return api.listProcesses().filter(([, parentId]) => parentId === parent).map(([pid]) => pid);
  }

  private static isHost(api: IWindowsProcessApi, parent: number, pid: number): boolean {
    const handle: bigint | number = api.openProcess(pid, ConsoleHosts.QUERY_LIMITED_INFORMATION);
    if (Object.isNumber(handle)) {
      if (ConsoleHosts.childrenOf(api, parent).includes(pid))
        throw new Error(`Opening child process ${pid} to read its image failed with Windows error ${handle}.`);

      return false;
    }
    try {
      if (!ConsoleHosts.childrenOf(api, parent).includes(pid))
        return false;
      const image: string | null = api.readImagePath(handle);
      if (Object.isNull(image))
        throw new Error(`Reading child process ${pid}'s image failed.`);

      return ConsoleHosts.NAMES.includes(win32.basename(image).toLowerCase());
    }
    finally {
      api.closeHandle(handle);
    }
  }
}
