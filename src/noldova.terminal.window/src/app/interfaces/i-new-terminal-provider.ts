/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IWindowPartContext } from "@noldova/desktop.window";

export interface INewTerminalProvider {
  readonly context: IWindowPartContext;
  readonly open: () => void | Promise<void>;
}
