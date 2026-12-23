/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const InterruptOutcome = {
  Sent: "Sent",
  Ended: "Ended",
  NotRun: "NotRun",
  Running: "Running",
  NotStarted: "NotStarted"
} as const;

export type InterruptOutcome = (typeof InterruptOutcome)[keyof typeof InterruptOutcome];
