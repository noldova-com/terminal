/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { onTestFinished } from "vitest";

export class TestField {
  public static add(): HTMLInputElement {
    const field: HTMLInputElement = document.body.appendChild(document.createElement("input"));
    onTestFinished(() => field.remove());
    return field;
  }
}
