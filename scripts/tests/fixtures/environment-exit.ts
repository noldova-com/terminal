/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

process.exitCode = process.env["NOLDOVA_RUNNER_PROBE"] === "passed" ? 7 : 3;
