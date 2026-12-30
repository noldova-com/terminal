/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class SshConfig {
  public readonly hosts: readonly string[];
  public readonly paths: readonly string[];

  public constructor(hosts: readonly string[], paths: readonly string[]) {
    this.hosts = hosts;
    this.paths = paths;
  }
}
