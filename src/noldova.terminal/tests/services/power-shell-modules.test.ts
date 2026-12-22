/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { Resources } from "../../src/resources.ts";
import { PowerShellModules } from "../../src/services/power-shell-modules.ts";

describe("PowerShellModules", () => {
  it.each(["echo made", "# A note\necho made", "$text = @'\nusing it\n'@\n$text", "processes", "[IO.File]::Exists('a')", "param = 1", "end", "# Only a note",
    "<# An open note", `${"<# a # note ##> ".repeat(100)}echo made`, String.empty])("loads PowerShell's own modules on a line of their own before %j", command => {
    assert.equal(PowerShellModules.loadBefore(command), `${Resources.powerShellModuleLoad}\n${command}`);
  });

  it.each(["using namespace System.IO\n[File]::Exists('a')", "param($name) $name", "[CmdletBinding()] param ([string]$name)\n$name",
    "[CmdletBinding()] <# A note #> param ([string]$name)\n$name", "param <# A note #> # Another\n ($name) $name", "begin { 1 } end { 2 }", "begin # A note\n{ 1 }",
    "`\nparam($name) $name", "\n# A note\r\n<# More\n#> Using module Az"])("leaves %j as it is, since its start must come first", command => {
    assert.equal(PowerShellModules.loadBefore(command), command);
  });
});
