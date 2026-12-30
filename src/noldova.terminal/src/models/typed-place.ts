/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalInputPart } from "@noldova/terminal.protocol";

/** Where the text of a typed command stands after its prompts, so that a window can color it later. Without parts that isn't known. */
export type TypedPlace = { readonly parts: readonly TerminalInputPart[]; readonly rightPrompt: number | null };
