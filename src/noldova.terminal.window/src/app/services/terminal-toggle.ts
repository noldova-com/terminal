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
import { ToggleProvidedException } from "../exceptions/toggle-provided.exception.ts";
import type { IToggleProvider } from "../interfaces/i-toggle-provider.ts";

export class TerminalToggle {
  private static provider: IToggleProvider | null = null;

  public static provide(context: IWindowPartContext, toggle: () => boolean | Promise<boolean>): () => void {
    if (!Object.isNull(TerminalToggle.provider))
      throw new ToggleProvidedException();
    const provider: IToggleProvider = { context, toggle };
    TerminalToggle.provider = provider;
    return () => {
      if (TerminalToggle.provider === provider)
        TerminalToggle.provider = null;
    };
  }

  public static async runAsync(): Promise<boolean> {
    const provider: IToggleProvider | null = TerminalToggle.provider;
    if (Object.isNull(provider))
      return false;
    try {
      return await provider.toggle() === true;
    }
    catch (error) {
      provider.context.log(Resources.formatToggleFailed(String(error)));
      return false;
    }
  }
}
