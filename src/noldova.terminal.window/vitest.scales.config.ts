/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import { mergeConfig } from "vitest/config";

import { ScreenScales } from "./scripts/screen-scales.ts";
import config from "./vitest.config.ts";

export default mergeConfig(config, { plugins: [new ScreenScales()] });
