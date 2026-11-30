/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ITerminalSessionEvents } from "@noldova/terminal.protocol";

export interface ITerminalListener extends ITerminalSessionEvents {
  onDetached?(): void;
}
