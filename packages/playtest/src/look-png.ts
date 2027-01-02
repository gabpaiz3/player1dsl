/** Pictures as PNG files, and several of them on one sheet, each under its frame's number. */

import { crc32, deflateSync } from 'node:zlib';
import { DIGIT_FONT } from '@player1dsl/runtime/font';
import { SCREEN_WIDTH } from './geometry.ts';
import { STELLA_NTSC } from './look-palette.ts';
import type { Drawn } from './look-screen.ts';

/** Three bytes a pixel, row by row. */
export interface Image {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
}

/** A frame that was asked for, and its picture. */
export interface Shown {
  readonly frame: number;
  readonly picture: Drawn;
}

/** A television's pixel is nearly twice as wide as it is high: 12 to 7. Whole numbers stay sharp. */
const WIDE = 2;

/** Lines `from` to `to` of a picture, `scale` rows a line. Lines it does not have are black. */
export function enlarge({ pixels }: Drawn, from: number, to: number, scale: number): Image {
  const width = SCREEN_WIDTH * WIDE * scale;
  const height = (to - from + 1) * scale;
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const line = from + Math.floor(y / scale);
    for (let x = 0; x < width; x += 1) {
      const colour = pixels[line * SCREEN_WIDTH + Math.floor(x / (WIDE * scale))] ?? 0;
      rgb.set(STELLA_NTSC[colour >> 1] ?? [], (y * width + x) * 3);
    }
  }
  return { width, height, rgb };
}

/** Between the pictures of a sheet, and behind the numbers: no black picture ends unseen. */
const GREY = 0x50;
const GAP = 8;
/** The digits are 8 by 8, drawn twice as large above each picture. */
const DIGIT = 16;
const LABEL = DIGIT + 4;

/** Pictures of one size, left to right and then down, each with its frame's number above it. */
export function sheet(
  pictures: readonly { readonly frame: number; readonly image: Image }[],
  columns: number,
): Image {
  const [one] = pictures;
  if (!one) throw new Error('no pictures');
  const across = one.image.width + GAP;
  const down = LABEL + one.image.height + GAP;
  const width = GAP + across * Math.min(columns, pictures.length);
  const height = GAP + down * Math.ceil(pictures.length / columns);
  const rgb = new Uint8Array(width * height * 3).fill(GREY);
  for (const [i, { frame, image }] of pictures.entries()) {
    const left = GAP + across * (i % columns);
    const top = GAP + down * Math.floor(i / columns);
    for (const [place, digit] of [...String(frame)].entries()) {
      for (let y = 0; y < DIGIT; y += 1) {
        const row = DIGIT_FONT[Number(digit)]?.[y >> 1] ?? 0;
        for (let x = 0; x < DIGIT; x += 1) {
          if (((row >> (7 - (x >> 1))) & 1) === 0) continue;
          const at = ((top + y) * width + left + place * DIGIT + x) * 3;
          rgb.fill(0xff, at, at + 3);
        }
      }
    }
    for (let y = 0; y < image.height; y += 1) {
      const row = image.rgb.subarray(y * image.width * 3, (y + 1) * image.width * 3);
      rgb.set(row, ((top + LABEL + y) * width + left) * 3);
    }
  }
  return { width, height, rgb };
}

const SIGNATURE = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
/** In every picture made here, straight after its header, so that no other is taken for one. */
const MARK = chunk('tEXt', Buffer.from('Software\0player1dsl: npm run look', 'latin1'));
/** After the signature and the header's chunk, which is 13 bytes and the 12 that every chunk has. */
const MARK_AT = SIGNATURE.length + 25;

/** Is this file a picture that `encodePng` made? */
export function isOurs(file: Uint8Array): boolean {
  return (
    SIGNATURE.equals(file.subarray(0, SIGNATURE.length)) &&
    Buffer.from(MARK).equals(file.subarray(MARK_AT, MARK_AT + MARK.length))
  );
}

/** The image as a PNG file: 8 bits a channel, three channels, no filter. */
export function encodePng({ width, height, rgb }: Image): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  // Each row is led by the number of its filter, and 0 is none.
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y += 1) {
    rows.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    MARK,
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(kind: string, data: Uint8Array): Uint8Array {
  const named = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(named));
  return Buffer.concat([length, named, check]);
}
