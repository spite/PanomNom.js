import { Stitcher } from "./Stitcher.js";
import { PanomNomError, ErrorCodes } from "./errors.js";

// Chrome's canvas limits; past them the canvas silently fails to allocate.
const MAX_CANVAS_SIDE = 32767;
const MAX_CANVAS_AREA = 268435456;

class Loader {
  // Options are forwarded to the Stitcher; `concurrency` caps how many tiles
  // are fetched at once, which is the setting that matters if Google starts
  // returning 429.
  constructor(options = {}) {
    this.canvas = document.createElement("canvas");
    this.stitcher = new Stitcher(this.canvas, options);
  }

  async load() {
    throw new Error(`${this.constructor.name} does not implement load()`);
  }

  // Starts a run and cancels the one before it, so two loads never share the canvas.
  begin() {
    this.cancel();
    this.controller = new AbortController();
    return this.controller.signal;
  }

  // Stops the load in progress, which then rejects with CANCELLED.
  cancel() {
    this.controller?.abort(
      new PanomNomError(ErrorCodes.CANCELLED, `${this.constructor.name} load was cancelled`)
    );
  }

  // Sizes the canvas, refusing a level too large to draw before any tile is fetched.
  sizeCanvas(width, height) {
    if (width > MAX_CANVAS_SIDE || height > MAX_CANVAS_SIDE || width * height > MAX_CANVAS_AREA) {
      throw new PanomNomError(
        ErrorCodes.INVALID_ZOOM,
        `${width}x${height} is larger than a browser canvas can hold; choose a lower zoom`
      );
    }
    this.canvas.width = width;
    this.canvas.height = height;
  }

  onProgress(cb) {
    this.stitcher.onProgress = cb;
  }
}

export { Loader, MAX_CANVAS_SIDE, MAX_CANVAS_AREA };
