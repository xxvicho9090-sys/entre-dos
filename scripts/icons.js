// Genera los íconos PNG (sin dependencias): dos anillos entrelazados sobre terracota.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
fs.mkdirSync(out, { recursive: true });

const BG = [176, 80, 58], FG = [247, 238, 226];
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };

function png(size, scale) {
  const r = size * 0.17 * scale, w = size * 0.022 * scale, gap = r * 0.62;
  const cx = size / 2, cy = size / 2;
  const raw = Buffer.alloc(size * (size * 3 + 1));
  const SS = 4;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + .5) / SS, py = y + (sy + .5) / SS;
        const d1 = Math.hypot(px - (cx - gap), py - cy), d2 = Math.hypot(px - (cx + gap), py - cy);
        if (Math.abs(d1 - r) < w || Math.abs(d2 - r) < w) hit++;
      }
      const a = hit / (SS * SS), o = y * (size * 3 + 1) + 1 + x * 3;
      for (let k = 0; k < 3; k++) raw[o + k] = Math.round(BG[k] * (1 - a) + FG[k] * a);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

fs.writeFileSync(path.join(out, 'icon-192.png'), png(192, 1));
fs.writeFileSync(path.join(out, 'icon-512.png'), png(512, 1));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), png(180, 1));
fs.writeFileSync(path.join(out, 'maskable-512.png'), png(512, 0.8));
console.log('Íconos generados en', out);
