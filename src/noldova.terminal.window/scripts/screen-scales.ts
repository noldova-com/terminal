/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import { playwright } from "@vitest/browser-playwright";

import type { IBrowserTestConfig } from "./interfaces/i-browser-test-config.ts";
import { Resources } from "./resources.ts";

/**
 * Runs the tests again in browsers started at other scales of the screen, beside the browser Angular's builder gives.
 * A scale that a page only emulates rounds its text in the page's own pixels, so it doesn't show where a real one puts it.
 */
export class ScreenScales {
  public readonly name: string = Resources.screenScalesPluginName;
  public readonly config: (config: IBrowserTestConfig) => IBrowserTestConfig = config => Object.isUndefined(config.test?.browser?.instances) ? {} : {
    test: {
      browser: {
        instances: Resources.screenScales.map(t => ({
          browser: Resources.testBrowser,
          name: Resources.formatScaledBrowser(t),
          headless: true,
          provider: playwright({ launchOptions: { args: [Resources.formatScreenScale(t)] } })
        }))
      }
    }
  };
}
