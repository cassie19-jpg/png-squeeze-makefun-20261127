import { deflateSync } from 'node:zlib';
import { screen, pngOfForm } from './scale.mjs';
import { ready, zlib as zopfliZlib } from './zopfli.mjs';

function zlibBest(data) {
  let best = deflateSync(data, { level: 9, strategy: 0, memLevel: 9, chunkSize: 32 * 1024 });
  for (const strategy of [1, 2, 3]) {
    const z = deflateSync(data, { level: 9, strategy, memLevel: 9, chunkSize: 32 * 1024 });
    if (z.length < best.length) best = z;
  }
  return best;
}

function itersFor(dataLen) {
  if (dataLen < 500_000) return 8;
  if (dataLen < 1_500_000) return 4;
  return 2;
}

export async function packAll(images) {
  await ready();
  const out = new Map();
  for (const { id, rgba, width, height } of images) {
    const s = screen(rgba, width, height, { brute: true });
    let best = zlibBest(s.data);
    const screenZ = Buffer.from(s.zlib.buffer, s.zlib.byteOffset, s.zlib.length);
    if (screenZ.length < best.length) best = screenZ;
    const zop = zopfliZlib(s.data, {
      numiterations: itersFor(s.data.length),
      blocksplittingmax: 8,
    });
    if (zop.length < best.length) best = Buffer.from(zop);
    out.set(id, pngOfForm(width, height, s.form, new Uint8Array(best)));
  }
  return out;
}
