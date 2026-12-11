import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const publicDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(publicDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crc = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crc, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderPngIcon(size, safeMarginRatio) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const cy = size / 2;
  const scale = size * (1 - safeMarginRatio * 2);
  const half = scale / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const t = (x + y) / (2 * size);

      // Background gradient: deep indigo (#1E1B4B) -> burnt amber (#7C2D12) -> gold (#D97706)
      let r, g, b;
      if (t < 0.55) {
        const u = t / 0.55;
        r = Math.round(30 + (124 - 30) * u);
        g = Math.round(27 + (45 - 27) * u);
        b = Math.round(75 + (18 - 75) * u);
      } else {
        const u = (t - 0.55) / 0.45;
        r = Math.round(124 + (217 - 124) * u);
        g = Math.round(45 + (119 - 45) * u);
        b = Math.round(18 + (6 - 18) * u);
      }

      // Normalized coordinates inside safe area [-1, 1]
      const nx = (x - cx) / half;
      const ny = (y - cy) / half;
      const dist = Math.hypot(nx, ny);

      // Outer golden ring
      if (dist >= 0.72 && dist <= 0.80) {
        r = 250;
        g = 204;
        b = 21;
      }

      // Stylized "I" bar on left
      if (nx >= -0.44 && nx <= -0.26 && ny >= -0.36 && ny <= 0.36) {
        r = 255;
        g = 255;
        b = 255;
      }

      // Stylized "N" monogram on right in bright gold
      const inLeftStem = nx >= -0.10 && nx <= 0.05 && ny >= -0.36 && ny <= 0.36;
      const inRightStem = nx >= 0.28 && nx <= 0.43 && ny >= -0.36 && ny <= 0.36;
      const diagY = ((nx - -0.02) / 0.36) * 0.72 - 0.36;
      const inDiag =
        nx >= -0.05 &&
        nx <= 0.38 &&
        ny >= -0.36 &&
        ny <= 0.36 &&
        Math.abs(ny - diagY) <= 0.14;

      if (inLeftStem || inRightStem || inDiag) {
        r = 253;
        g = 230;
        b = 138;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.writeFileSync(path.join(publicDir, 'pwa-192x192.png'), renderPngIcon(192, 0.06));
fs.writeFileSync(path.join(publicDir, 'pwa-512x512.png'), renderPngIcon(512, 0.06));
fs.writeFileSync(
  path.join(publicDir, 'pwa-maskable-512x512.png'),
  renderPngIcon(512, 0.15)
);
fs.writeFileSync(
  path.join(publicDir, 'apple-touch-icon.png'),
  renderPngIcon(180, 0.08)
);
console.log('Generated INDUFUKU PNG icons in public/');
