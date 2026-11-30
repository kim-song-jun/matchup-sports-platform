import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RichContentRenderer } from './rich-content-renderer';
import type { V1RichContentDocument } from '@/types/api';

function docWithLink(href: string): V1RichContentDocument {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '링크', marks: [{ type: 'link', attrs: { href } }] }],
      },
    ],
  };
}

describe('RichContentRenderer link handling', () => {
  it('renders a lowercase https link as an external anchor with rel-noopener protections', () => {
    render(<RichContentRenderer content={docWithLink('https://example.com')} />);

    const anchor = screen.getByRole('link', { name: '링크' });
    expect(anchor.tagName).toBe('A');
    expect(anchor).toHaveAttribute('target', '_blank');
    expect(anchor).toHaveAttribute('rel', 'noopener noreferrer nofollow');
  });

  it('still treats an uppercase-scheme HTTPS link as external (case-insensitive scheme match)', () => {
    render(<RichContentRenderer content={docWithLink('HTTPS://example.com')} />);

    const anchor = screen.getByRole('link', { name: '링크' });
    expect(anchor.tagName).toBe('A');
    expect(anchor).toHaveAttribute('target', '_blank');
    expect(anchor).toHaveAttribute('rel', 'noopener noreferrer nofollow');
  });

  it('renders a relative path link via next/link (no rel-noopener, internal navigation)', () => {
    render(<RichContentRenderer content={docWithLink('/tournaments/1')} />);

    const anchor = screen.getByRole('link', { name: '링크' });
    expect(anchor).toHaveAttribute('href', '/tournaments/1');
    expect(anchor).not.toHaveAttribute('target');
  });
});

function docWithImage(src: string): V1RichContentDocument {
  return { type: 'doc', content: [{ type: 'image', attrs: { src, alt: '공지 사진' } }] };
}

describe('RichContentRenderer 이미지', () => {
  it('업로드 이미지는 원본이 아니라 최적화기를 거친 폭 후보로 받는다', () => {
    render(<RichContentRenderer content={docWithImage('/uploads/2026/11/notice.png')} />);

    const img = screen.getByRole('img', { name: '공지 사진' });
    const src = new URL(img.getAttribute('src') ?? '', 'http://localhost');
    expect(src.pathname).toBe('/_next/image');
    expect(src.searchParams.get('url')).toBe('/uploads/2026/11/notice.png');
    const widths = (img.getAttribute('srcset') ?? '').split(',').map((entry) => {
      const [candidate] = entry.trim().split(' ');
      return Number(new URL(candidate, 'http://localhost').searchParams.get('w'));
    });
    // sizes="(max-width: 640px) 100vw, 760px" 에서 고를 수 있도록 좁은 폭부터 넓은 폭까지 후보가 있다.
    expect(Math.min(...widths)).toBeLessThanOrEqual(640);
    expect(Math.max(...widths)).toBeGreaterThanOrEqual(760);
  });

  describe('첫 그림 우선 로드(priorityFirstImage)', () => {
    const image = (name: string, extra: Record<string, unknown> = {}) => ({
      type: 'image' as const,
      attrs: { src: `/uploads/2026/11/${name}.png`, alt: name, ...extra },
    });
    const doc = (...content: NonNullable<V1RichContentDocument['content']>): V1RichContentDocument => ({ type: 'doc', content });

    it('첫 그림만 바로 불러오고 높은 우선순위를 주며, 나머지는 스크롤 때 불러온다', () => {
      render(<RichContentRenderer priorityFirstImage content={doc(image('first'), image('second'), image('third'))} />);

      const first = screen.getByRole('img', { name: 'first' });
      expect(first).toHaveAttribute('loading', 'eager');
      expect(first).toHaveAttribute('fetchpriority', 'high');
      for (const name of ['second', 'third']) {
        const later = screen.getByRole('img', { name });
        expect(later).toHaveAttribute('loading', 'lazy');
        expect(later).not.toHaveAttribute('fetchpriority');
      }
    });

    it('저장된 실제 크기를 너비·높이로 실어 그림이 오기 전에 같은 비율의 자리를 잡는다', () => {
      render(<RichContentRenderer priorityFirstImage content={doc(image('portrait', { width: 1080, height: 1350 }))} />);

      const portrait = screen.getByRole('img', { name: 'portrait' });
      expect(portrait).toHaveAttribute('width', '1080');
      expect(portrait).toHaveAttribute('height', '1350');
      expect(portrait).not.toHaveClass('tm-rich-image-unsized');
    });

    it('크기를 모르는 그림은 고정 자리(tm-rich-image-unsized)에 그려 그림이 와도 높이가 바뀌지 않는다', () => {
      render(
        <RichContentRenderer
          content={doc(image('legacy'), image('half', { width: 640, height: null }), image('broken', { width: 0, height: 480 }))}
        />,
      );

      for (const name of ['legacy', 'half', 'broken']) {
        const img = screen.getByRole('img', { name });
        expect(img).toHaveClass('tm-rich-image-unsized');
        expect(img).toHaveAttribute('width', '1200');
        expect(img).toHaveAttribute('height', '800');
      }
    });

    it('옵션이 없으면(공지 본문 등) 모든 그림이 지금처럼 늦게 불러온다', () => {
      render(<RichContentRenderer content={doc(image('first'), image('second'))} />);

      for (const name of ['first', 'second']) {
        const img = screen.getByRole('img', { name });
        expect(img).toHaveAttribute('loading', 'lazy');
        expect(img).not.toHaveAttribute('fetchpriority');
      }
    });

    it('화면에 그려지지 않는 그림(대체 텍스트 없음)은 첫 그림으로 치지 않는다', () => {
      render(
        <RichContentRenderer
          priorityFirstImage
          content={doc({ type: 'image', attrs: { src: '/uploads/2026/11/hidden.png', alt: '' } }, image('visible'), image('after'))}
        />,
      );

      expect(screen.getByRole('img', { name: 'visible' })).toHaveAttribute('loading', 'eager');
      expect(screen.getByRole('img', { name: 'after' })).toHaveAttribute('loading', 'lazy');
    });

    it('목록 안에 든 그림도 문서에서 가장 앞이면 첫 그림이다', () => {
      render(
        <RichContentRenderer
          priorityFirstImage
          content={doc(
            { type: 'bulletList', content: [{ type: 'listItem', content: [image('nested')] }] },
            image('later'),
          )}
        />,
      );

      expect(screen.getByRole('img', { name: 'nested' })).toHaveAttribute('loading', 'eager');
      expect(screen.getByRole('img', { name: 'later' })).toHaveAttribute('loading', 'lazy');
    });
  });

  it('최적화기가 받아 올 수 없는 외부 이미지 URL 은 그대로 둔다', () => {
    render(<RichContentRenderer content={docWithImage('https://images.example.com/notice.png')} />);

    const img = screen.getByRole('img', { name: '공지 사진' });
    expect(img).toHaveAttribute('src', 'https://images.example.com/notice.png');
    expect(img).not.toHaveAttribute('srcset');
  });
});
