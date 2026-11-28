// Adaptive PNG packer for make.fun png-squeeze-01. MIT.
// Builds on the contest kit's png.mjs helpers (MIT) and filter ideas from pngjs (MIT).
import { deflateSync } from 'node:zlib';
import { ihdrOf, pngOf } from './png.mjs';

function paethPredictor(left, above, upLeft) {
  const p = left + above - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - above);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) return left;
  if (pb <= pc) return above;
  return upLeft;
}

function filterRow(type, src, prev, out, bpp) {
  const n = src.length;
  out[0] = type;
  if (type === 0) {
    out.set(src, 1);
    return;
  }
  if (type === 1) {
    for (let i = 0; i < n; i++) out[i + 1] = (src[i] - (i >= bpp ? src[i - bpp] : 0)) & 255;
    return;
  }
  if (type === 2) {
    if (!prev) { out.set(src, 1); out[0] = 0; return; }
    for (let i = 0; i < n; i++) out[i + 1] = (src[i] - prev[i]) & 255;
    return;
  }
  if (type === 3) {
    for (let i = 0; i < n; i++) {
      const left = i >= bpp ? src[i - bpp] : 0;
      const up = prev ? prev[i] : 0;
      out[i + 1] = (src[i] - ((left + up) >> 1)) & 255;
    }
    return;
  }
  // Paeth
  for (let i = 0; i < n; i++) {
    const left = i >= bpp ? src[i - bpp] : 0;
    const up = prev ? prev[i] : 0;
    const upLeft = prev && i >= bpp ? prev[i - bpp] : 0;
    out[i + 1] = (src[i] - paethPredictor(left, up, upLeft)) & 255;
  }
}

function absSum(buf) {
  let s = 0;
  for (let i = 1; i < buf.length; i++) {
    const v = buf[i];
    s += v < 128 ? v : 256 - v;
  }
  return s;
}

function filterAdaptive(px, width, height, bpp) {
  const byteWidth = width * bpp;
  const raw = new Uint8Array((byteWidth + 1) * height);
  const row = new Uint8Array(byteWidth);
  const trial = new Uint8Array(byteWidth + 1);
  const bestRow = new Uint8Array(byteWidth + 1);
  let prev = null;
  let rawPos = 0;
  for (let y = 0; y < height; y++) {
    row.set(px.subarray(y * byteWidth, y * byteWidth + byteWidth));
    let bestScore = Infinity;
    for (let t = 0; t <= 4; t++) {
      filterRow(t, row, prev, trial, bpp);
      const score = absSum(trial);
      if (score < bestScore) {
        bestScore = score;
        bestRow.set(trial);
      }
    }
    raw.set(bestRow, rawPos);
    prev = Uint8Array.from(row);
    rawPos += byteWidth + 1;
  }
  return raw;
}

function filterFixed(px, width, height, bpp, type) {
  const byteWidth = width * bpp;
  const raw = new Uint8Array((byteWidth + 1) * height);
  const row = new Uint8Array(byteWidth);
  let prev = null;
  let rawPos = 0;
  for (let y = 0; y < height; y++) {
    row.set(px.subarray(y * byteWidth, y * byteWidth + byteWidth));
    const dest = raw.subarray(rawPos, rawPos + byteWidth + 1);
    filterRow(type, row, prev, dest, bpp);
    prev = row.slice();
    rawPos += byteWidth + 1;
  }
  return raw;
}

function deflateBest(raw) {
  let best = null;
  for (const strategy of [0, 1, 2, 3]) {
    const c = deflateSync(raw, { level: 9, strategy, chunkSize: 32 * 1024, windowBits: 15, memLevel: 9 });
    if (!best || c.length < best.length) best = c;
  }
  return best;
}

function encodeFiltered(raw, width, height, colorType, plte, trns) {
  const compressed = deflateBest(raw);
  const chunks = [['IHDR', ihdrOf(width, height, colorType)]];
  if (plte) chunks.push(['PLTE', plte]);
  if (trns) chunks.push(['tRNS', trns]);
  chunks.push(['IDAT', new Uint8Array(compressed)]);
  chunks.push(['IEND', new Uint8Array(0)]);
  return pngOf(chunks);
}

function tryEncode(px, width, height, bpp, colorType, plte, trns) {
  let best = null;
  // adaptive
  {
    const raw = filterAdaptive(px, width, height, bpp);
    const png = encodeFiltered(raw, width, height, colorType, plte, trns);
    best = png;
  }
  // fixed types that often win on screenshots
  for (const t of [0, 1, 2, 3, 4]) {
    const raw = filterFixed(px, width, height, bpp, t);
    const png = encodeFiltered(raw, width, height, colorType, plte, trns);
    if (png.length < best.length) best = png;
  }
  return best;
}

function analyze(rgba, width, height) {
  const n = width * height;
  const colors = new Map();
  let gray = true;
  let opaque = true;
  let grayAlpha = true;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2], a = rgba[o + 3];
    if (r !== g || g !== b) gray = false;
    if (a !== 255) opaque = false;
    if (r !== g || g !== b) grayAlpha = false;
    const key = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
    if (!colors.has(key)) colors.set(key, colors.size);
    if (colors.size > 256 && !gray && !opaque) {
      // still track gray/opaque fully; palette useless past 256
    }
  }
  // finish gray/opaque scan if we early-exited palette? we didn't early exit loops above fully for gray
  // Actually we always scan all pixels above. Good.
  return { colors, gray, opaque, grayAlpha: gray }; // grayAlpha same as gray here for RGB equality; alpha separate via opaque
}

function toGray(rgba, width, height) {
  const out = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) out[j] = rgba[i];
  return out;
}

function toGrayAlpha(rgba, width, height) {
  const out = new Uint8Array(width * height * 2);
  for (let i = 0, j = 0; i < rgba.length; i += 4) {
    out[j++] = rgba[i];
    out[j++] = rgba[i + 3];
  }
  return out;
}

function toRgb(rgba, width, height) {
  const out = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4) {
    out[j++] = rgba[i];
    out[j++] = rgba[i + 1];
    out[j++] = rgba[i + 2];
  }
  return out;
}

function toPalette(rgba, width, height, colors) {
  // colors: Map key->index
  const n = colors.size;
  const plte = new Uint8Array(n * 3);
  const alphas = new Uint8Array(n);
  let needsTrns = false;
  for (const [key, idx] of colors) {
    const r = (key >>> 24) & 255;
    const g = (key >>> 16) & 255;
    const b = (key >>> 8) & 255;
    const a = key & 255;
    plte[idx * 3] = r;
    plte[idx * 3 + 1] = g;
    plte[idx * 3 + 2] = b;
    alphas[idx] = a;
    if (a !== 255) needsTrns = true;
  }
  const indexed = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const key = ((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]) >>> 0;
    indexed[p] = colors.get(key);
  }
  let trns = null;
  if (needsTrns) {
    // trim trailing opaque alphas
    let last = n - 1;
    while (last >= 0 && alphas[last] === 255) last--;
    trns = alphas.subarray(0, last + 1);
  }
  return { indexed, plte, trns };
}

/** Encode RGBA image to smallest accepted PNG we can find quickly. */
export function pack(rgba, width, height) {
  const { colors, gray, opaque } = analyze(rgba, width, height);
  let best = null;

  const consider = (png) => {
    if (!best || png.length < best.length) best = png;
  };

  if (colors.size <= 256) {
    const { indexed, plte, trns } = toPalette(rgba, width, height, colors);
    consider(tryEncode(indexed, width, height, 1, 3, plte, trns));
  }

  if (gray && opaque) {
    consider(tryEncode(toGray(rgba, width, height), width, height, 1, 0, null, null));
  } else if (gray && !opaque) {
    consider(tryEncode(toGrayAlpha(rgba, width, height), width, height, 2, 4, null, null));
  }

  if (opaque) {
    consider(tryEncode(toRgb(rgba, width, height), width, height, 3, 2, null, null));
  }

  // always try full RGBA
  consider(tryEncode(rgba, width, height, 4, 6, null, null));

  return best;
}
