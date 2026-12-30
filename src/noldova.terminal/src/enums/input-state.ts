/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Whether what is typed into a terminal may go to others too, and theirs to it. Only an open one shares. */
export const InputState = {
  Open: "Open",
  /** It asks for hidden input, such as a password. */
  Hidden: "Hidden",
  /** An ssh connection is being opened. */
  SigningIn: "SigningIn",
  /** An ssh tab from before the restart, which connects at the person's own Enter there. */
  NotConnected: "NotConnected",
  /** Its state couldn't be read. */
  Unknown: "Unknown"
} as const;

export type InputState = typeof InputState[keyof typeof InputState];
