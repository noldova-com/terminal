/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** A lasting shell. */
export interface ListedShell {
  readonly key: string;
  readonly program: string;
  readonly hasExited: boolean;
}

/** The shells that live on without the app, in the terminal host this version can reach. */
export interface ListedShells {
  /** The host that answered; null when none runs. */
  readonly hostId: string | null;
  readonly shells: readonly ListedShell[];
  /** Another version's terminal host may run and hold shells that can't be reached. */
  readonly mayOthersRun: boolean;
}
