/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalLine } from "@noldova/terminal.protocol";

/** What a line shows, without its colors, and whether it goes on from the one before. */
export type LineText = Pick<TerminalLine, "isWrapped" | "text">;
