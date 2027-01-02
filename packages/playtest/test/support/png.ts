import { crc32, inflateSync } from 'node:zlib';

/** A PNG read back: three bytes a pixel. */
export interface Decoded {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
}

/**
 * Reads the two kinds of PNG the tests and `tools/look-stella.ts` meet: 8 bits a channel,
 * colour with or without alpha, not interlaced. Anything else throws. Written apart from the
 * encoder it checks, and it reads Windows' own PNGs too, so it was not made to agree with it.
 */
export function decodePng(file: Uint8Array): Decoded {
  const bytes = Buffer.from(file);
  if (bytes.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') throw new Error('not a PNG');
  let header: Buffer | undefined;
  let ended = false;
  const data: Buffer[] = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const kind = bytes.toString('latin1', at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    const checked = crc32(bytes.subarray(at + 4, at + 8 + length));
    if (bytes.readUInt32BE(at + 8 + length) !== checked) throw new Error(`a damaged ${kind}`);
    if (kind === 'IHDR') header = body;
    if (kind === 'IDAT') data.push(body);
    if (kind === 'IEND') ended = true;
    at += length + 12;
  }
  if (!header || !ended) throw new Error('a PNG with no start or no end');
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const channels = { 2: 3, 6: 4 }[header[9] ?? -1];
  if (header[8] !== 8 || !channels || header[12] !== 0) throw new Error('a PNG of another kind');

  const packed = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  if (packed.length !== height * (stride + 1)) throw new Error('a PNG of the wrong length');
  const rgb = new Uint8Array(width * height * 3);
  let above = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = packed[y * (stride + 1)] ?? 0;
    const row = new Uint8Array(packed.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i += 1) {
      const left = row[i - channels] ?? 0;
      const up = above[i] ?? 0;
      const corner = above[i - channels] ?? 0;
      row[i] = (row[i] ?? 0) + predicted(filter, left, up, corner);
    }
    for (let x = 0; x < width; x += 1) {
      rgb.set(row.subarray(x * channels, x * channels + 3), (y * width + x) * 3);
    }
    above = row;
  }
  return { width, height, rgb };
}

/** The PNG specification's five filters. */
function predicted(filter: number, left: number, up: number, corner: number): number {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  if (filter !== 4) throw new Error(`PNG filter ${filter}`);
  const estimate = left + up - corner;
  const [a, b, c] = [left, up, corner].map((near) => Math.abs(estimate - near)) as [
    number,
    number,
    number,
  ];
  return a <= b && a <= c ? left : b <= c ? up : corner;
}
