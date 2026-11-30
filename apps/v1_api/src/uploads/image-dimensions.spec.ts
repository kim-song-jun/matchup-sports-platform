import { readFileSync } from 'fs';
import * as path from 'path';
import { parseImageDimensions } from './image-dimensions';

// sharp 로 만든 실제 파일. EXIF 방향 6 파일은 50×40 으로 저장돼 있고 돌려 그리면 40×50 이다.
const fixture = (name: string) => readFileSync(path.join(__dirname, '../../test/fixtures/images', name));

describe('parseImageDimensions', () => {
  it.each([
    'portrait-40x50.png',
    'portrait-40x50.jpg',
    'portrait-40x50-progressive.jpg',
    'portrait-40x50-lossy.webp',
    'portrait-40x50-lossless.webp',
    'portrait-40x50-alpha.webp',
  ])('%s 의 크기를 머리에서 읽는다', (name) => {
    expect(parseImageDimensions(fixture(name))).toEqual({ width: 40, height: 50 });
  });

  it('EXIF 방향이 돌려 그리라고 하면 가로·세로를 바꿔 화면 크기를 준다', () => {
    expect(parseImageDimensions(fixture('stored-50x40-exif-orientation-6.jpg'))).toEqual({ width: 40, height: 50 });
  });

  it('프레임 머리 전에 끝난 JPEG·이미지가 아닌 내용은 null', () => {
    const jpeg = fixture('portrait-40x50.jpg');
    const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
    expect(sof).toBeGreaterThan(0);
    expect(parseImageDimensions(jpeg.subarray(0, sof + 4))).toBeNull();
    expect(parseImageDimensions(Buffer.from('%PDF-1.7 not an image'))).toBeNull();
    expect(parseImageDimensions(Buffer.alloc(0))).toBeNull();
  });
});
