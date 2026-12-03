/**
 * Generates crisp multi-resolution PNGs + Windows .ico for Recodme's
 * Owlio 2.0-inspired Obsidian + Luminous Indigo-Violet cinema-lens emblem.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve(process.cwd(), 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sdRoundedRect(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;
  const pq0x = v0x - e0x * clamp((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y), 0, 1);
  const pq0y = v0y - e0y * clamp((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y), 0, 1);
  const pq1x = v1x - e1x * clamp((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y), 0, 1);
  const pq1y = v1y - e1y * clamp((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y), 0, 1);
  const pq2x = v2x - e2x * clamp((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y), 0, 1);
  const pq2y = v2y - e2y * clamp((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y), 0, 1);
  const s = Math.sign(e0x * e2y - e0y * e2x);
  const d0 = pq0x * pq0x + pq0y * pq0y;
  const d1 = pq1x * pq1x + pq1y * pq1y;
  const d2 = pq2x * pq2x + pq2y * pq2y;
  const c0 = s * (v0x * e0y - v0y * e0x);
  const c1 = s * (v1x * e1y - v1y * e1x);
  const c2 = s * (v2x * e2y - v2y * e2x);
  const minD = Math.sqrt(Math.min(d0, d1, d2));
  const minC = Math.min(c0, c1, c2);
  return -minD * Math.sign(minC);
}

function renderIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const half = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5 - half) / half;
      const ny = (y + 0.5 - half) / half;
      const dist = Math.hypot(nx, ny);

      const dTile = sdRoundedRect(nx, ny, 0.92, 0.92, 0.44);
      const aa = 2.0 / size;
      const mask = 1 - smoothstep(-aa, aa, dTile);
      if (mask <= 0.001) continue;

      // Obsidian-Indigo gradient tile
      const gradT = clamp((nx * 0.45 + ny * 0.55 + 1) * 0.5, 0, 1);
      let r = mix(36, 11, gradT);
      let g = mix(30, 11, gradT);
      let b = mix(70, 17, gradT);

      // Luminous violet studio glow
      const halo = Math.exp(-dist * dist * 2.9) * 0.42;
      r = mix(r, 139, halo);
      g = mix(g, 110, halo);
      b = mix(b, 255, halo);

      // Soft lavender rim highlight
      const rim = smoothstep(-0.045, -0.015, dTile) * (1 - smoothstep(-0.015, 0.01, dTile));
      r = mix(r, 196, rim * 0.45);
      g = mix(g, 181, rim * 0.45);
      b = mix(b, 253, rim * 0.55);

      // Sculpted camera frame outline
      const dCam = sdRoundedRect(nx, ny, 0.58, 0.46, 0.24);
      const camFill = 1 - smoothstep(-aa, aa, dCam);
      r = mix(r, 15, camFill * 0.72);
      g = mix(g, 14, camFill * 0.72);
      b = mix(b, 27, camFill * 0.72);

      const camStroke = 1 - smoothstep(0.038 - aa, 0.038 + aa, Math.abs(dCam));
      const lt = clamp((nx + ny + 1) * 0.5, 0, 1);
      r = mix(r, mix(221, 109, lt), camStroke);
      g = mix(g, mix(214, 74, lt), camStroke);
      b = mix(b, mix(254, 255, lt), camStroke);

      // Inner lens ring
      const lensRing = 1 - smoothstep(0.02 - aa, 0.02 + aa, Math.abs(dist - 0.29));
      r = mix(r, 167, lensRing * 0.75);
      g = mix(g, 139, lensRing * 0.75);
      b = mix(b, 250, lensRing * 0.85);

      // Rounded cinema play prism core
      const dTri = sdTriangle(nx, ny, -0.08, -0.15, -0.08, 0.15, 0.17, 0.0) - 0.025;
      const triAlpha = 1 - smoothstep(-aa, aa, dTri);
      r = mix(r, mix(245, 167, lt), triAlpha);
      g = mix(g, mix(243, 139, lt), triAlpha);
      b = mix(b, 255, triAlpha);

      // Crimson live REC jewel top-right inside camera body
      const dotDist = Math.hypot(nx - 0.37, ny + 0.27);
      const dotAlpha = 1 - smoothstep(0.062 - aa, 0.062 + aa, dotDist);
      r = mix(r, 239, dotAlpha);
      g = mix(g, 68, dotAlpha);
      b = mix(b, 68, dotAlpha);

      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(clamp(r, 0, 255));
      buf[idx + 1] = Math.round(clamp(g, 0, 255));
      buf[idx + 2] = Math.round(clamp(b, 0, 255));
      buf[idx + 3] = Math.round(clamp(mask * 255, 0, 255));
    }
  }
  return buf;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function buildICO(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  for (let i = 0; i < entries.length; i++) {
    const { size, png } = entries[i];
    const base = i * 16;
    dir[base] = size >= 256 ? 0 : size;
    dir[base + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, base + 4);
    dir.writeUInt16LE(32, base + 6);
    dir.writeUInt32LE(png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += png.length;
  }
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

const sizes = [16, 32, 48, 64, 128, 256];
const icoEntries = [];
for (const size of sizes) {
  const png = encodePNG(size, renderIconRGBA(size));
  fs.writeFileSync(path.join(outDir, `recodme-${size}.png`), png);
  if ([16, 32, 48, 256].includes(size)) icoEntries.push({ size, png });
}
fs.writeFileSync(path.join(outDir, 'recodme.ico'), buildICO(icoEntries));
console.log('Regenerated Luminous Violet Recodme PNG icons + recodme.ico');
