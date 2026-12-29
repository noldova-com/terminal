/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
/** What a Vitest config holds of the browsers its tests run in. */
export interface IBrowserTestConfig {
  readonly test?: { readonly browser?: { readonly instances?: readonly object[] } };
}
