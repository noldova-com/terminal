/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What @xterm/addon-webgl keeps to itself: how it paints the cells' backgrounds and mixes the letters in, which a see-through terminal needs,
 * where in a cell it draws a letter, which text over the canvas needs, and the canvas it draws each letter on first, which the letters' weight needs.
 */
export interface IWebglInternals {
  readonly _renderer: {
    readonly dimensions: IWebglDimensions;
    readonly _canvas: HTMLCanvasElement;
    readonly _gl: WebGL2RenderingContext;
    /** Missing while the terminal has no size yet. */
    readonly _charAtlas?: { readonly _tmpCanvas: HTMLCanvasElement };
    readonly _rectangleRenderer: { readonly value: IWebglBackgrounds };
    _initializeWebGLState(): unknown;
  };
}

/** The sizes the addon draws by, in the screen's pixels, and the height the page gives a row, in its own. */
export interface IWebglDimensions {
  readonly device: { readonly char: IWebglCharacterBox; readonly cell: { readonly height: number }; readonly canvas: { readonly height: number } };
  readonly css: { readonly cell: { readonly height: number } };
}

/** A letter's box in its cell, in the screen's pixels. */
export interface IWebglCharacterBox {
  readonly top: number;
  readonly height: number;
}

export interface IWebglBackgrounds {
  renderBackgrounds(): void;
  _updateRectangle(vertices: { readonly attributes: Float32Array }, offset: number, foreground: number, background: number, start: number, end: number, row: number): void;
}
