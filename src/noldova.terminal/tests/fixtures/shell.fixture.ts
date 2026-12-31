/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { TerminalShellKind } from "@noldova/terminal.protocol";

import { Shell } from "../../src/models/shell.ts";

export class ShellFixture {
  public static ofKind(kind: TerminalShellKind): Shell {
    return new Shell(kind, kind, kind, "/bin/sh", [], false);
  }

  public static ofBash(file: string): Shell {
    return new Shell("git-bash", "Git Bash", TerminalShellKind.Bash, file, ["--login", "-i"], false);
  }

  public static ofDistribution(name: string): Shell {
    return new Shell(`wsl-${name}`, name, TerminalShellKind.Wsl, "C:\\wsl.exe", ["-d", name], false);
  }
}
