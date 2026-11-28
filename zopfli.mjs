// Thin sync wrapper around vendored @gfx/zopfli WASM (Apache-2.0).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const z = require('./vendor/zopfli/libzopfli.js');

let readyPromise = null;
export function ready() {
  if (z.calledRun) return Promise.resolve();
  if (!readyPromise) {
    readyPromise = new Promise((resolve) => {
      const prev = z.onRuntimeInitialized;
      z.onRuntimeInitialized = () => {
        if (typeof prev === 'function') prev();
        resolve();
      };
      const t = setInterval(() => {
        if (z.calledRun) {
          clearInterval(t);
          resolve();
        }
      }, 5);
    });
  }
  return readyPromise;
}

/** Zlib-wrapped zopfli compress. Call after ready(). */
export function zlib(input, opts = {}) {
  const numiterations = opts.numiterations ?? 15;
  const blocksplitting = opts.blocksplitting !== false;
  const blocksplittingmax = opts.blocksplittingmax ?? 15;
  const byteBuffer = input instanceof Uint8Array ? input : new Uint8Array(input);
  const bufferPtr = z.allocate(byteBuffer, 'i8', z.ALLOC_NORMAL);
  const output = z._createZopfliJsOutput();
  z._compress(
    bufferPtr,
    byteBuffer.length,
    output,
    1,
    false,
    false,
    numiterations,
    blocksplitting,
    blocksplittingmax,
  );
  const outputPtr = z._getBuffer(output);
  const outputSize = z._getBufferSize(output);
  const result = z.HEAPU8.slice(outputPtr, outputPtr + outputSize);
  z._deallocate(outputPtr);
  z._deallocate(output);
  z._deallocate(bufferPtr);
  return result;
}
