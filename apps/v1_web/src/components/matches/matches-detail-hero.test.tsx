/**
 * 매치 상세 상단 요약. 큰 히어로 대신 썸네일 옆에 상태·제목을 놓는다(시안).
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { resolveNextImageSrc } from '@/test/next-image';
import { getMatchDetailViewModel } from './matches.view-model';
import { MatchDetailPageView } from './matches-page';

vi.mock('next/link', () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => '/matches/m1', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/v1-ui/shell-override', () => ({ useShellOverride: () => undefined }));

function detail(image: string | null) {
  const base = getMatchDetailViewModel();
  const { container } = render(<MatchDetailPageView model={{ ...base, match: { ...base.match, image } }} />);
  return { base, container, thumb: container.querySelector<HTMLElement>('.tm-solo-summary .tm-match-row-thumb')! };
}

const illustration = (thumb: HTMLElement) => resolveNextImageSrc(thumb.querySelector('img')!);

describe('매치 상세 상단 요약', () => {
  it('사진이 없으면 썸네일에 종목 그림을 넣고 종목 이름도 글로 남긴다', () => {
    const { base, container, thumb } = detail(null);

    expect(illustration(thumb)).toMatch(/^\/illustrations\//);
    expect(container.querySelector('.tm-solo-summary-text')).toHaveTextContent(base.match.sport);
  });

  it('사진이 있으면 그림 대신 사진을 배경으로 깐다', () => {
    const { thumb } = detail('/uploads/real.webp');

    expect(thumb.querySelector('img')).toBeNull();
    expect(thumb.style.backgroundImage).toContain('/_next/image?url=%2Fuploads%2Freal.webp');
  });

  it('뒤로가기와 공유가 그림 유무와 상관없이 남는다', () => {
    detail(null);

    expect(screen.getAllByRole('link', { name: '뒤로가기' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: '공유' })).toBeInTheDocument();
  });
});
