/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IWindowPartContext } from "@noldova/desktop.window";

import { Resources } from "../../resources.ts";
import { NewTerminalProvidedException } from "../exceptions/new-terminal-provided.exception.ts";
import type { INewTerminalProvider } from "../interfaces/i-new-terminal-provider.ts";
import { NewTerminalProvider } from "../models/new-terminal-provider.ts";

export class TerminalNew {
  private static provider: INewTerminalProvider | null = null;

  public static get isProvided(): boolean {
    return !Object.isNull(TerminalNew.provider);
  }

  public static provide(context: IWindowPartContext, open: () => void | Promise<void>): () => void {
    if (!Object.isNull(TerminalNew.provider))
      throw new NewTerminalProvidedException();
    const provider: INewTerminalProvider = new NewTerminalProvider(context, open);
    TerminalNew.provider = provider;
    return () => {
      if (TerminalNew.provider === provider)
        TerminalNew.provider = null;
    };
  }

  public static async runAsync(): Promise<boolean> {
    const provider: INewTerminalProvider | null = TerminalNew.provider;
    if (Object.isNull(provider))
      return false;
    try {
      await provider.open();
    }
    catch (error) {
      provider.context.log(Resources.formatNewTerminalFailed(String(error)));
    }
    return true;
  }
}
