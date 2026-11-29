import { BadRequestException } from '@nestjs/common';
import { normalizeRichContent, plainTextToRichContent, withImageDimensions, type RichContentNode } from './rich-content';

function managedImage(index: number, extension = 'webp') {
  const suffix = index.toString(16).padStart(12, '0');
  const assetId = `11111111-1111-4111-8111-${suffix}`;
  return {
    type: 'image',
    attrs: {
      assetId,
      src: `/uploads/2026/07/${assetId}.${extension}`,
      alt: `Managed image ${index}`,
    },
  };
}

describe('rich content contract', () => {
  it('upgrades legacy text while preserving authored line breaks', () => {
    const result = normalizeRichContent(undefined, '첫 줄\n둘째 줄\n\n다음 문단');
    expect(result.plainText).toBe('첫 줄\n둘째 줄\n다음 문단');
    expect(result.document).toEqual(plainTextToRichContent('첫 줄\n둘째 줄\n\n다음 문단'));
  });

  it('accepts safe links and managed images', () => {
    const result = normalizeRichContent({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '매치 보기', marks: [{ type: 'link', attrs: { href: '/matches' } }] }] },
        { type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp', alt: '경기 안내 이미지' } },
      ],
    });
    expect(result.assets).toEqual([{
      assetId: '11111111-1111-4111-8111-111111111111',
      url: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp',
    }]);
    expect(result.plainText).toContain('경기 안내 이미지');
  });

  it('accepts Tiptap default null alignment and omits it from canonical JSON', () => {
    const result = normalizeRichContent({
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { textAlign: null }, content: [{ type: 'text', text: 'Default alignment' }] },
        { type: 'heading', attrs: { level: 2, textAlign: null }, content: [{ type: 'text', text: 'Heading' }] },
      ],
    });

    expect(result.document).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Default alignment' }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Heading' }] },
      ],
    });
  });

  it('still rejects unsupported text alignment values', () => {
    expect(() => normalizeRichContent({
      type: 'doc',
      content: [{ type: 'paragraph', attrs: { textAlign: 'justify' }, content: [{ type: 'text', text: 'Invalid alignment' }] }],
    })).toThrow(BadRequestException);
  });

  it('accepts Tiptap image null defaults and omits them from canonical JSON', () => {
    const result = normalizeRichContent({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Image' }] },
        {
          type: 'image',
          attrs: {
            assetId: '11111111-1111-4111-8111-111111111111',
            src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp',
            alt: 'Managed image',
            title: null,
            width: null,
            height: null,
          },
        },
      ],
    });

    expect(result.document.content[1].attrs).toEqual({
      assetId: '11111111-1111-4111-8111-111111111111',
      src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp',
      alt: 'Managed image',
    });
  });

  it('stores an image width and height sent together', () => {
    const image = managedImage(1);
    const result = normalizeRichContent({
      type: 'doc',
      content: [{ ...image, attrs: { ...image.attrs, width: 1080, height: 1350 } }],
    });

    expect(result.document.content[0].attrs).toMatchObject({ width: 1080, height: 1350 });
  });

  it('collapses trailing spaces and tabs before newlines the same way as before', () => {
    const result = normalizeRichContent(undefined, '첫 줄 \t\n둘째 줄\t \t\n다음 줄');
    expect(result.plainText).toBe('첫 줄\n둘째 줄\n다음 줄');
  });

  it('stays fast on a pathological run of tabs with no matching newline (ReDoS regression)', () => {
    // MAX_TEXT_LENGTH caps a single text node at 10,000 chars, so a leading char + 9,998 tabs +
    // a mismatching trailing char is the worst case a caller can actually submit; the polynomial
    // regex this guards against previously took 1.5s+ on 50,000 tabs, so 100ms is a generous
    // ceiling. A visible character on both ends (instead of an all-tab string) survives the
    // final `.trim()` so the assertion below can check the tab run wasn't touched either.
    const tabs = '\t'.repeat(9_998);
    const pathological = `가${tabs}x`;
    const started = performance.now();
    const result = normalizeRichContent({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: pathological }] }],
    });
    const elapsedMs = performance.now() - started;

    expect(result.plainText).toBe(pathological);
    expect(elapsedMs).toBeLessThan(100);
  });

  it.each(['jpg', 'jpeg', 'png', 'webp'])('accepts a managed %s image URL', (extension) => {
    const image = managedImage(1, extension);
    const result = normalizeRichContent({ type: 'doc', content: [image] });

    expect(result.assets).toEqual([{
      assetId: image.attrs.assetId,
      url: image.attrs.src,
    }]);
    expect(result.plainText).toContain(image.attrs.alt);
  });

  it('accepts exactly 10 managed images and rejects the 11th', () => {
    const tenImages = Array.from({ length: 10 }, (_, index) => managedImage(index + 1));
    expect(normalizeRichContent({ type: 'doc', content: tenImages }).assets).toHaveLength(10);

    const elevenImages = [...tenImages, managedImage(11)];
    expect(() => normalizeRichContent({ type: 'doc', content: elevenImages })).toThrow(BadRequestException);
  });

  it('accepts Tiptap empty text blocks and canonicalizes their missing content', () => {
    const result = normalizeRichContent({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Visible content' }] },
        { type: 'paragraph' },
        { type: 'heading', attrs: { level: 2 } },
      ],
    });

    expect(result.document.content[1]).toEqual({ type: 'paragraph', content: [] });
    expect(result.document.content[2]).toEqual({ type: 'heading', attrs: { level: 2 }, content: [] });
  });

  it('omits Tiptap link presentation defaults from canonical JSON', () => {
    const result = normalizeRichContent({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text',
          text: 'Link',
          marks: [{
            type: 'link',
            attrs: {
              href: '/matches',
              target: '_blank',
              rel: 'noopener noreferrer nofollow',
              class: null,
              title: null,
            },
          }],
        }],
      }],
    });

    expect(result.document.content[0].content?.[0].marks).toEqual([
      { type: 'link', attrs: { href: '/matches' } },
    ]);
  });

  it('accepts marks retained by Tiptap on a hard break', () => {
    const result = normalizeRichContent({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Bold line', marks: [{ type: 'bold' }] },
          { type: 'hardBreak', marks: [{ type: 'bold' }] },
          { type: 'text', text: 'Next line', marks: [{ type: 'bold' }] },
        ],
      }],
    });

    expect(result.plainText).toBe('Bold line\nNext line');
    expect(result.document.content[0].content?.[1]).toEqual({
      type: 'hardBreak',
      marks: [{ type: 'bold' }],
    });
  });

  it('still rejects unsupported marks retained on a hard break', () => {
    expect(() => normalizeRichContent({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Visible content' },
          { type: 'hardBreak', marks: [{ type: 'code' }] },
        ],
      }],
    })).toThrow(BadRequestException);
  });

  it.each([
    { type: 'doc', content: [null] },
    { type: 'doc', content: [{ type: 'paragraph', content: null }] },
    { type: 'doc', content: [{ type: 'html', attrs: { value: '<script>alert(1)</script>' } }] },
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '위험', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }] },
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Target', marks: [{ type: 'link', attrs: { href: '/matches', target: '_self' } }] }] }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: 'data:image/png;base64,abc', alt: '위험 이미지' } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: 'https://example.com/a.png', alt: '외부 이미지' } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp', alt: 'Sized image', width: 320 } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp', alt: 'Fractional size', width: 320.5, height: 400 } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp', alt: 'Zero size', width: 0, height: 400 } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp', alt: 'String size', width: '320', height: '400' } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: 'not-a-uuid', src: '/uploads/2026/07/not-a-uuid.webp', alt: 'Invalid id' } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp', alt: '   ' } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp', alt: 'Unknown attr', loading: 'lazy' } }] },
    {
      type: 'doc',
      content: [
        { type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.webp', alt: 'First URL' } },
        { type: 'image', attrs: { assetId: '11111111-1111-4111-8111-111111111111', src: '/uploads/2026/07/11111111-1111-4111-8111-111111111111.png', alt: 'Second URL' } },
      ],
    },
  ])('rejects unsafe or unsupported documents', (document) => {
    expect(() => normalizeRichContent(document)).toThrow(BadRequestException);
  });
});

describe('withImageDimensions', () => {
  const sized = { width: 1080, height: 1350 };
  const read = jest.fn(async (src: string) => (src.includes('missing') ? null : sized));

  it('크기 없는 이미지에만 파일에서 읽은 크기를 채우고, 원본 문서는 바꾸지 않는다', async () => {
    const legacy = managedImage(1);
    const stored = { ...managedImage(2), attrs: { ...managedImage(2).attrs, width: 640, height: 480 } };
    const missing = { ...managedImage(3), attrs: { ...managedImage(3).attrs, src: '/uploads/2026/07/missing.webp' } };
    const document: RichContentNode = {
      type: 'doc',
      content: [legacy, { type: 'bulletList', content: [{ type: 'listItem', content: [stored] }] }, missing],
    };
    const snapshot = JSON.parse(JSON.stringify(document));

    const result = await withImageDimensions(document, read);

    expect(result.content?.[0].attrs).toEqual({ ...legacy.attrs, ...sized });
    expect(result.content?.[1].content?.[0].content?.[0].attrs).toEqual(stored.attrs);
    expect(result.content?.[2].attrs).toEqual(missing.attrs);
    expect(read).not.toHaveBeenCalledWith(stored.attrs.src);
    expect(document).toEqual(snapshot);
  });

  it('본문이 없으면 그대로 돌려준다', async () => {
    await expect(withImageDimensions(null, read)).resolves.toBeNull();
  });
});
