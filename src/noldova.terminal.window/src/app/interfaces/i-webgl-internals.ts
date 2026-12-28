/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What @xterm/addon-webgl keeps to itself and a see-through terminal needs: how it paints the cells' backgrounds and mixes the letters in. */
export interface IWebglInternals {
  readonly _renderer: {
    readonly _gl: WebGL2RenderingContext;
    readonly _rectangleRenderer: { readonly value: IWebglBackgrounds };
    _initializeWebGLState(): unknown;
  };
}

export interface IWebglBackgrounds {
  renderBackgrounds(): void;
  _updateRectangle(vertices: { readonly attributes: Float32Array }, offset: number, foreground: number, background: number, start: number, end: number, row: number): void;
}
