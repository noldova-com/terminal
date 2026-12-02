/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IWindowPartContext } from "@noldova/desktop.window";

import type { INewTerminalProvider } from "../interfaces/i-new-terminal-provider.ts";

export class NewTerminalProvider implements INewTerminalProvider {
  public readonly context: IWindowPartContext;
  public readonly open: () => void | Promise<void>;

  public constructor(context: IWindowPartContext, open: () => void | Promise<void>) {
    this.context = context;
    this.open = open;
  }
}
