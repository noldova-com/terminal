/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { defineConfig } from "vitest/config";

// Each test starts the built app with a data folder of its own, so the files run one after another: windows would take the focus from each other.
export default defineConfig({
  cacheDir: "_build/vite-e2e",
  test: {
    name: "app",
    include: ["e2e/**/*.e2e.test.ts"],
    globalSetup: ["e2e/prepared-app.setup.ts"],
    fileParallelism: false,
    testTimeout: 150_000,
    hookTimeout: 120_000
  }
});
