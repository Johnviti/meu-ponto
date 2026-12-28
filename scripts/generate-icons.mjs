// Desenha o ícone do app e grava PNGs e o ICO. Uso: node scripts/generate-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const OUT = fileURLToPath(new URL('../apps/desktop/resources/icons/', import.meta.url));
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const BLUE = [0x0b, 0x4e, 0xa2];
const WHITE = [0xff, 0xff, 0xff];
const YELLOW = [0xf5, 0xc5, 0x18];
const SAMPLES = 8;

/** Distância de um ponto a um segmento. */
function toSegment(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** Cor em coordenadas de -1 a 1 (y para baixo), ou null se transparente. */
function colorAt(x, y, size) {
  const r = Math.hypot(x, y);
  if (r > 0.98) return null;
  if (r > 0.76) return BLUE;
  // Em tamanhos pequenos os ponteiros engrossam e as marcas somem.
  const small = size <= 32;
  if (toSegment(x, y, 0, 0, 0.36, 0.22) < (small ? 0.13 : 0.08)) return YELLOW;
  if (toSegment(x, y, 0, 0, 0, -0.5) < (small ? 0.12 : 0.07)) return BLUE;
  if (r < (small ? 0.14 : 0.12)) return BLUE;
  if (!small)
    for (let q = 0; q < 4; q++) {
      const a = (q * Math.PI) / 2;
      if (
        toSegment(
          x,
          y,
          Math.cos(a) * 0.6,
          Math.sin(a) * 0.6,
          Math.cos(a) * 0.67,
          Math.sin(a) * 0.67,
        ) < 0.035
      )
        return BLUE;
    }
  return WHITE;
}

function draw(size) {
  const pixels = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      let hits = 0;
      for (let s = 0; s < SAMPLES * SAMPLES; s++) {
        const x = ((px + ((s % SAMPLES) + 0.5) / SAMPLES) / size) * 2 - 1;
        const y = ((py + (Math.floor(s / SAMPLES) + 0.5) / SAMPLES) / size) * 2 - 1;
        const color = colorAt(x, y, size);
        if (!color) continue;
        hits++;
        for (let c = 0; c < 3; c++) sum[c] += color[c];
      }
      if (!hits) continue;
      const at = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) pixels[at + c] = Math.round(sum[c] / hits);
      pixels[at + 3] = Math.round((hits / SAMPLES ** 2) * 255);
    }
  return pixels;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function png(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++)
    pixels.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** BMP de 32 bits, como o NSIS e o Explorer esperam nos tamanhos menores que 256. */
function dib(size, pixels) {
  const maskStride = Math.ceil(size / 32) * 4;
  const out = Buffer.alloc(40 + size * size * 4 + maskStride * size);
  out.writeUInt32LE(40, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8);
  out.writeUInt16LE(1, 12);
  out.writeUInt16LE(32, 14);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const from = ((size - 1 - y) * size + x) * 4;
      const to = 40 + (y * size + x) * 4;
      out.set([pixels[from + 2], pixels[from + 1], pixels[from], pixels[from + 3]], to);
      if (pixels[from + 3] === 0)
        out[40 + size * size * 4 + y * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  return out;
}

function ico(images) {
  const directory = Buffer.alloc(6 + images.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(images.length, 4);
  let offset = directory.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + i * 16;
    directory[at] = size % 256;
    directory[at + 1] = size % 256;
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(data.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([directory, ...images.map((i) => i.data)]);
}

mkdirSync(OUT, { recursive: true });
const images = SIZES.map((size) => {
  const pixels = draw(size);
  const file = png(size, pixels);
  writeFileSync(`${OUT}icon-${size}.png`, file);
  return { size, data: size === 256 ? file : dib(size, pixels) };
});
writeFileSync(`${OUT}icon.ico`, ico(images));
console.log(`Ícones gravados em ${OUT}`);
