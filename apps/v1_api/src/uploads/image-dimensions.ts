export type ImageDimensions = { width: number; height: number };

/** 본문 이미지 노드가 받는 가로·세로 상한(JPEG 머리가 담을 수 있는 최대값). */
export const MAX_IMAGE_DIMENSION = 65_535;

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const JPEG_SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const EXIF_HEADER = Buffer.from('457869660000', 'hex');

export function isImageDimension(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_IMAGE_DIMENSION;
}

/**
 * PNG·JPEG·WebP 머리에서 화면에 그려지는 크기를 읽는다. JPEG 의 EXIF 방향 5~8 은 브라우저와 Next 이미지
 * 최적화기가 돌려 그리므로 가로·세로를 바꿔 돌려준다. 읽을 수 없으면 null.
 */
export function parseImageDimensions(buffer: Buffer): ImageDimensions | null {
  const dimensions = parsePng(buffer) ?? parseWebp(buffer) ?? parseJpeg(buffer);
  return dimensions && isImageDimension(dimensions.width) && isImageDimension(dimensions.height) ? dimensions : null;
}

function parsePng(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE) || buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function parseWebp(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 30 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return null;
  switch (buffer.toString('ascii', 12, 16)) {
    case 'VP8 ':
      if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) return null;
      return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
    case 'VP8L': {
      if (buffer[20] !== 0x2f) return null;
      const bits = buffer.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 'VP8X':
      return { width: buffer.readUIntLE(24, 3) + 1, height: buffer.readUIntLE(27, 3) + 1 };
    default:
      return null;
  }
}

function parseJpeg(buffer: Buffer): ImageDimensions | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  let orientation = 1;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    // 프레임 머리 전에 스캔·끝 표시가 오면 크기를 알 수 없다.
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2) return null;
    const payload = offset + 4;
    const end = offset + 2 + length;
    if (marker === 0xe1) orientation = readExifOrientation(buffer.subarray(payload, Math.min(end, buffer.length))) ?? orientation;
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (payload + 5 > buffer.length) return null;
      const height = buffer.readUInt16BE(payload + 1);
      const width = buffer.readUInt16BE(payload + 3);
      return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
    }
    offset = end;
  }
  return null;
}

function readExifOrientation(segment: Buffer): number | null {
  if (segment.length < 14 || !segment.subarray(0, 6).equals(EXIF_HEADER)) return null;
  const tiff = segment.subarray(6);
  const byteOrder = tiff.toString('ascii', 0, 2);
  if (byteOrder !== 'II' && byteOrder !== 'MM') return null;
  const little = byteOrder === 'II';
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  if (u16(2) !== 42) return null;
  const ifd = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (ifd + 2 > tiff.length) return null;
  const entries = u16(ifd);
  for (let index = 0; index < entries; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return null;
}
