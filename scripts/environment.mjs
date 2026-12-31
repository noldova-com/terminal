/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from "node:path";

const ownNames = /^(?:npm_.*|INIT_CWD|NODE_ENV|ELECTRON_RUN_AS_NODE)$/iu;
const ownFolder = /[\\/]node_modules[\\/]\.bin[\\/]?$|[\\/]node-gyp-bin[\\/]?$/u;

/**
 * Takes away what npm adds to the environment of a script it runs, since every tab hands its environment on: with it, an npm in a tab would follow this
 * start's settings instead of its own.
 */
export function withoutNpm(environment) {
  const kept = Object.fromEntries(Object.entries(environment).filter(([name]) => !ownNames.test(name)));
  if (environment.npm_execpath === undefined)
    return kept;
  if (kept.NODE === environment.npm_node_execpath)
    delete kept.NODE;
  // npm says "vi" when the person chose no editor.
  if (kept.EDITOR === "vi")
    delete kept.EDITOR;
  delete kept.COLOR;
  // npm puts its folders first; the same kind of folder further on is the person's own.
  // Windows mostly spells the variable "Path".
  for (const name of Object.keys(kept).filter(t => t.toUpperCase() === "PATH")) {
    const folders = kept[name].split(path.delimiter);
    const first = folders.findIndex(t => !ownFolder.test(t));
    kept[name] = folders.slice(Math.max(first, 0)).join(path.delimiter);
  }
  return kept;
}
