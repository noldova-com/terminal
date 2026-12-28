/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { WebglAddon } from "@xterm/addon-webgl";

import { Resources } from "../../resources.ts";
import type { IWebglBackgrounds, IWebglInternals } from "../interfaces/i-webgl-internals.ts";

/**
 * Keeps a see-through terminal clear where @xterm/addon-webgl 0.19.0 doesn't. It paints a solid box behind each cell that has an attribute beside its
 * colors, such as dim, italic or a link, even when the cell has no background of its own; and it makes a solid background see-through under half-clear letters.
 * Such a box is drawn clear here, over the terminal's background, which is painted already. While the terminal isn't see-through, the addon draws as it does on
 * its own. This needs another look when the addon's pin moves.
 */
export class ClearCells {
  public static apply(addon: WebglAddon, isSeeThrough: () => boolean): void {
    const renderer: IWebglInternals["_renderer"] = (addon as unknown as IWebglInternals)._renderer;
    const initialize: () => unknown = renderer._initializeWebGLState.bind(renderer);
    // The renderer starts anew after it lost and got back its WebGL context.
    renderer._initializeWebGLState = () => {
      const state: unknown = initialize();
      ClearCells.prepare(renderer, isSeeThrough);
      return state;
    };
    ClearCells.prepare(renderer, isSeeThrough);
  }

  private static prepare(renderer: IWebglInternals["_renderer"], isSeeThrough: () => boolean): void {
    const { _gl: gl } = renderer;
    const backgrounds: IWebglBackgrounds = renderer._rectangleRenderer.value;
    const update: IWebglBackgrounds["_updateRectangle"] = backgrounds._updateRectangle.bind(backgrounds);
    backgrounds._updateRectangle = (vertices, offset, foreground, background, start, end, row) => {
      update(vertices, offset, foreground, background, start, end, row);
      if (isSeeThrough() && (foreground & Resources.inverseFlag) === 0 && (background & Resources.colorModeMask) === 0)
        vertices.attributes[offset + Resources.rectangleAlphaIndex] = 0;
    };
    const render: () => void = backgrounds.renderBackgrounds.bind(backgrounds);
    // The backgrounds are the first thing each picture draws, so the letters after them mix in the same way.
    backgrounds.renderBackgrounds = () => {
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, isSeeThrough() ? gl.ONE : gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      render();
    };
  }
}
