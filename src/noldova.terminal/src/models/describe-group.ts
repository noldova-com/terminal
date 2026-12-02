/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class DescribeGroup {
  public readonly names: string[] = [];
  public readonly answer: PromiseWithResolvers<ReadonlyMap<string, string> | null> = Promise.withResolvers<ReadonlyMap<string, string> | null>();
}
