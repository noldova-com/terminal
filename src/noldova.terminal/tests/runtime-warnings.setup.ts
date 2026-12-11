/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { beforeEach } from "vitest";

import { RuntimeWarnings } from "./fixtures/runtime-warnings.fixture.ts";

beforeEach(({ onTestFailed }) => {
  RuntimeWarnings.clear();
  onTestFailed(() => RuntimeWarnings.print());
});
