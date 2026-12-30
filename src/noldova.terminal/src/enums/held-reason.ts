/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Why a line stayed in its own terminal. */
export const HeldReason = {
  /** Hidden input was asked for, or its last line looks like it. */
  Secret: "Secret",
  /** Tab was used, which completes the line. */
  Tab: "Tab",
  /** Another key or text that can make another line of it. */
  Key: "Key",
  /** The terminal didn't show the line as it was typed. */
  Unseen: "Unseen",
  /** Something typed stood there that wasn't shared. */
  Begun: "Begun",
  SigningIn: "SigningIn",
  NotConnected: "NotConnected",
  /** The system didn't tell what the terminal waits for. */
  Unknown: "Unknown"
} as const;

export type HeldReason = (typeof HeldReason)[keyof typeof HeldReason];
