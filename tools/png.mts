// Minimal 8-bit PNG reader/writer. The pixel pipeline only has to line frames
// up side by side and measure opaque pixels, so a dependency would buy nothing
// that node:zlib and a hundred lines do not already cover.

import { Buffer } from 'node:buffer';
import { deflateSync, inflateSync } from 'node:zlib';

export interface PngImage {
  readonly width: number;
  readonly height: number;
  readonly data: Buffer;
}

export interface PixelBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = new Map<number, number>([[0, 1], [2, 3], [3, 1], [4, 2], [6, 4]]);

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let c = -1;
  for (const byte of buffer) {
    const entry = CRC_TABLE[(c ^ byte) & 0xff];
    if (entry === undefined) throw new RangeError('CRC table index is out of range');
    c = entry ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Returns straight-alpha RGBA bytes. */
export function decodePng(buffer: Buffer): PngImage {
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let width = 0;
  let height = 0;
  let colorType = 0;
  let palette: Buffer | null = null;
  let alphas: Buffer | null = null;
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body.readUInt8(8);
      colorType = body.readUInt8(9);
      if (depth !== 8) throw new Error(`unsupported bit depth ${String(depth)}`);
      if (body.readUInt8(12) !== 0) throw new Error('interlaced PNG is unsupported');
    } else if (type === 'PLTE') palette = Buffer.from(body);
    else if (type === 'tRNS') alphas = Buffer.from(body);
    else if (type === 'IDAT') idat.push(Buffer.from(body));
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  const channels = CHANNELS.get(colorType);
  if (channels === undefined) throw new Error(`unsupported color type ${String(colorType)}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const flat = Buffer.alloc(height * stride);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    const filter = raw.readUInt8(rowStart);
    const line = raw.subarray(rowStart + 1, (y + 1) * (stride + 1));
    const out = flat.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? out.readUInt8(x - channels) : 0;
      const up = previous.readUInt8(x);
      const upLeft = x >= channels ? previous.readUInt8(x - channels) : 0;
      const value = line.readUInt8(x);
      out[x] = filter === 0 ? value
        : filter === 1 ? value + left
          : filter === 2 ? value + up
            : filter === 3 ? value + ((left + up) >> 1)
              : value + paeth(left, up, upLeft);
    }
    previous = out;
  }
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i += 1, p += 4) {
    const s = i * channels;
    if (colorType === 6) {
      data[p] = flat.readUInt8(s);
      data[p + 1] = flat.readUInt8(s + 1);
      data[p + 2] = flat.readUInt8(s + 2);
      data[p + 3] = flat.readUInt8(s + 3);
    } else if (colorType === 2) {
      data[p] = flat.readUInt8(s);
      data[p + 1] = flat.readUInt8(s + 1);
      data[p + 2] = flat.readUInt8(s + 2);
      data[p + 3] = 255;
    } else if (colorType === 0) {
      const gray = flat.readUInt8(s);
      data[p] = gray;
      data[p + 1] = gray;
      data[p + 2] = gray;
      data[p + 3] = 255;
    } else if (colorType === 4) {
      const gray = flat.readUInt8(s);
      data[p] = gray;
      data[p + 1] = gray;
      data[p + 2] = gray;
      data[p + 3] = flat.readUInt8(s + 1);
    } else {
      if (palette === null) throw new Error('indexed PNG has no palette');
      const index = flat.readUInt8(s);
      data[p] = palette.readUInt8(index * 3);
      data[p + 1] = palette.readUInt8(index * 3 + 1);
      data[p + 2] = palette.readUInt8(index * 3 + 2);
      data[p + 3] = alphas !== null && index < alphas.length ? alphas.readUInt8(index) : 255;
    }
  }
  return { width, height, data };
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}

/** Writes straight-alpha RGBA at 8 bits per channel, no interlacing. */
export function encodePng({ width, height, data }: PngImage): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Lays frames out left to right on one row; every frame must match in size. */
export function composeRow(frames: readonly PngImage[]): PngImage {
  const first = frames[0];
  if (first === undefined) throw new Error('a sprite row needs at least one frame');
  const { width, height } = first;
  const sheet = {
    width: width * frames.length,
    height,
    data: Buffer.alloc(width * frames.length * height * 4),
  };
  frames.forEach((frame, index) => {
    if (frame.width !== width || frame.height !== height) {
      throw new Error('frames in one clip must share a canvas size');
    }
    for (let y = 0; y < height; y += 1) {
      frame.data.copy(
        sheet.data,
        (y * sheet.width + index * width) * 4,
        y * width * 4,
        (y + 1) * width * 4,
      );
    }
  });
  return sheet;
}

/** Bounding box of pixels above the alpha-test threshold, or null if empty. */
export function opaqueBounds(
  { width, height, data }: PngImage,
  threshold = 51,
): PixelBounds | null {
  let minX = width; let minY = height; let maxX = -1; let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data.readUInt8((y * width + x) * 4 + 3) <= threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}
