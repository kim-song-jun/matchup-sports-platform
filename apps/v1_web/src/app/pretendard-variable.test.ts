import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const CSS = readFileSync(path.join(ROOT, 'src/app/pretendard-variable.css'), 'utf8');
const FULL_FONT = readFileSync(path.join(ROOT, 'public/fonts/PretendardVariable.woff2'));

function readBase128(buf: Buffer, at: number): [number, number] {
  let value = 0;
  for (let i = 0; i < 5; i += 1) {
    const byte = buf[at + i];
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) return [value, at + i + 1];
  }
  throw new Error('bad UIntBase128');
}

/** Code points of a WOFF2 font's (3,10) format-12 cmap. cmap is never transformed in WOFF2, so it is read as-is. */
function woff2CodePoints(font: Buffer): Set<number> {
  expect(font.toString('latin1', 0, 4)).toBe('wOF2');
  const numTables = font.readUInt16BE(12);
  const compressedSize = font.readUInt32BE(20);
  let at = 48;
  let offset = 0;
  let cmap: [number, number] | null = null;
  for (let i = 0; i < numTables; i += 1) {
    const flags = font[at];
    at += 1;
    let tag: string;
    if ((flags & 0x3f) === 0x3f) {
      tag = font.toString('latin1', at, at + 4);
      at += 4;
    } else {
      tag = (flags & 0x3f) === 0 ? 'cmap' : ''; // known-tag index 0 is cmap
    }
    const version = flags >> 6;
    const isGlyfOrLoca = (flags & 0x3f) === 10 || (flags & 0x3f) === 11;
    let length: number;
    [length, at] = readBase128(font, at);
    if (isGlyfOrLoca ? version === 0 : version !== 0) [length, at] = readBase128(font, at);
    if (tag === 'cmap') cmap = [offset, length];
    offset += length;
  }
  if (!cmap) throw new Error('no cmap table');
  const data = brotliDecompressSync(font.subarray(at, at + compressedSize));
  const table = data.subarray(cmap[0], cmap[0] + cmap[1]);
  const points = new Set<number>();
  for (let i = 0; i < table.readUInt16BE(2); i += 1) {
    const record = 4 + i * 8;
    if (table.readUInt16BE(record) !== 3 || table.readUInt16BE(record + 2) !== 10) continue;
    const sub = table.readUInt32BE(record + 4);
    expect(table.readUInt16BE(sub)).toBe(12);
    for (let g = 0; g < table.readUInt32BE(sub + 12); g += 1) {
      const group = sub + 16 + g * 12;
      for (let cp = table.readUInt32BE(group); cp <= table.readUInt32BE(group + 4); cp += 1) points.add(cp);
    }
  }
  return points;
}

const FACES = [...CSS.matchAll(/@font-face\{([^}]*)\}/g)].map(([, body]) => ({
  src: /url\("([^"]+)"\)/.exec(body)?.[1] ?? '',
  ranges: /unicode-range:([^;}]+)/.exec(body)?.[1] ?? '',
}));

function covered(): Set<number> {
  const points = new Set<number>();
  for (const { ranges } of FACES) {
    for (const part of ranges.split(',')) {
      const [from, to = from] = part.trim().slice(2).split('-');
      for (let cp = parseInt(from, 16); cp <= parseInt(to, 16); cp += 1) points.add(cp);
    }
  }
  return points;
}

describe('Pretendard Variable dynamic subset', () => {
  it('every code point of the full font is reachable through some subset unicode-range', () => {
    const full = woff2CodePoints(FULL_FONT);
    expect(full.size).toBe(14336);
    const union = covered();
    const missing = [...full].filter((cp) => !union.has(cp)).map((cp) => `U+${cp.toString(16)}`);
    expect(missing).toEqual([]);
    // Symbols the UI draws (minus, check, warning, command, refresh arrows).
    for (const cp of [0x2212, 0x2713, 0x26a0, 0x2318, 0x21bb, 0x21ba]) expect(union.has(cp)).toBe(true);
  });

  it('every face points at a file that exists under the versioned font directory', () => {
    expect(FACES).toHaveLength(93);
    for (const { src } of FACES) {
      expect(src).toMatch(/^\/fonts\/pretendard-1\.3\.9\//);
      expect(existsSync(path.join(ROOT, 'public', src))).toBe(true);
    }
  });
});
