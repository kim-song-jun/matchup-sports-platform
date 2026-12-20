/**
 * 매치 상세 히어로의 사진 유무 분기. 사진이 없으면 종목 공통 그림 칸을 그리지 않고 배지·제목이
 * 첫 줄이며, 사진이 있으면 사진 히어로 그대로다.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { resolveNextImageSrc } from '@/test/next-image';
import { getMatchDetailViewModel } from './matches.view-model';
import { MatchDetailPageView } from './matches-page';

vi.mock('next/link', () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => '/matches/m1', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/v1-ui/shell-override', () => ({ useShellOverride: () => undefined }));

function detail(image: string | null) {
  const base = getMatchDetailViewModel();
  return { ...base, match: { ...base.match, image } };
}

function illustrationImages(container: HTMLElement) {
  return Array.from(container.querySelectorAll('img')).filter((img) => resolveNextImageSrc(img)?.startsWith('/illustrations/'));
}

describe('사진 없는 매치 상세 히어로', () => {
  it('종목 공통 그림 칸을 그리지 않고, 히어로는 카피 블록만 가진다', () => {
    const { container } = render(<MatchDetailPageView model={detail(null)} />);

    const hero = container.querySelector('.tm-match-detail-hero') as HTMLElement;
    expect(hero.classList.contains('tm-match-detail-hero-plain')).toBe(true);
    expect(hero.querySelector('.tm-match-hero-graphic')).toBeNull();
    expect(hero.querySelector('img')).toBeNull();
    expect(illustrationImages(container)).toHaveLength(0);
    // 그림을 뺀 자리를 종목 배지가 말해야 한다 — 정보가 같이 사라지면 안 된다.
    expect(within(hero).getByText(getMatchDetailViewModel().match.sport)).toHaveClass('tm-match-detail-sport-badge');
  });

  it('뒤로가기·공유는 카피 위 첫 줄에 남는다 — 그림이 없어도 둘 다 눌러서 쓸 수 있다', () => {
    const { container } = render(<MatchDetailPageView model={detail(null)} />);

    const overlay = container.querySelector('.tm-match-detail-hero .tm-match-detail-overlay') as HTMLElement;
    const actions = overlay.querySelector('.tm-match-hero-actions') as HTMLElement;
    expect(overlay.firstElementChild).toBe(actions);
    expect(within(actions).getByRole('link', { name: '뒤로가기' })).toBeInTheDocument();
    expect(within(actions).getByRole('button', { name: '공유' })).toBeInTheDocument();
    // 줄 다음이 배지 줄이다(제목 블록이 그 아래로 이어진다).
    expect(actions.nextElementSibling?.querySelector('.tm-badge')).not.toBeNull();
  });

  it('카피는 인라인 흰 글씨가 아니라 클래스로 색을 받는다 — 밝은 바탕에서 되돌릴 수 있어야 한다', () => {
    const { container } = render(<MatchDetailPageView model={detail(null)} />);

    const meta = container.querySelector('.tm-match-detail-meta') as HTMLElement;
    expect(meta).not.toBeNull();
    expect(meta.style.color).toBe('');
  });

  it('모바일에서는 버튼 줄이 흐름 안에 있고, 절대배치는 공유 버튼만 남는 데스크톱에서만 쓴다', () => {
    // 모바일에서 버튼 줄이 절대배치면 그림 칸이 사라진 자리에서 배지와 겹친다.
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const base = css.match(/^\.tm-match-detail-hero-plain \.tm-match-hero-actions\s*\{([^}]*)\}/m)?.[1] ?? '';
    const desktop = css.match(/^ {2}\.tm-match-detail-hero-plain \.tm-match-hero-actions\s*\{([^}]*)\}/m)?.[1] ?? '';

    expect(base).toBeTruthy();
    expect(base).not.toMatch(/position:\s*absolute/);
    expect(desktop).toMatch(/position:\s*absolute/);
  });
});

describe('사진 있는 매치 상세 히어로', () => {
  it('기존 사진 히어로 구조를 그대로 둔다', () => {
    const { container } = render(<MatchDetailPageView model={detail('/uploads/real.webp')} />);

    const hero = container.querySelector('.tm-match-detail-hero') as HTMLElement;
    expect(hero.classList.contains('tm-match-detail-hero-plain')).toBe(false);
    expect(hero.querySelector('.tm-match-hero-graphic')).toBeNull();
    expect(illustrationImages(container)).toHaveLength(0);
    // 원본이 아니라 폭에 맞춘 최적화 주소(<1024px 1200, ≥1024px 1920)를 클래스가 골라 받아야 한다.
    expect(hero.classList.contains('tm-responsive-bg')).toBe(true);
    expect(hero.style.backgroundImage).toBe('');
    expect(hero.style.getPropertyValue('--tm-bg-image')).toBe('url("/_next/image?url=%2Fuploads%2Freal.webp&w=1200&q=75")');
    expect(hero.style.getPropertyValue('--tm-bg-image-wide')).toBe('url("/_next/image?url=%2Fuploads%2Freal.webp&w=1920&q=75")');
  });
});

/**
 * 매치 상세 제목 굵기 (2026-09-08 alpha 실측 · ultracode 감사).
 *
 * 데스크톱 페이지 헤드의 `h1`(`.tm-text-heading`, 24/700)과 히어로의 `h2`
 * (`.tm-match-detail-title`)가 **같은 `match.title` 문자열**을 보여주는데, 크기는 같고
 * 굵기만 700 vs 800 으로 갈려 있었다 — 한 화면에서 같은 제목이 두 무게로 보인다.
 */
describe('매치 상세 제목 — 두 헤딩이 같은 무게', () => {
  it('히어로 h2 가 페이지 제목과 같은 크기·굵기를 쓴다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const strip = (v: string) => v.replace(/\/\*[\s\S]*?\*\//g, '');

    const heading = strip(css.match(/^\.tm-text-heading\s*\{([^}]*)\}/m)?.[1] ?? '');
    const detail = strip(css.match(/^\.tm-match-detail-title\s*\{([^}]*)\}/m)?.[1] ?? '');

    expect(heading).toBeTruthy();
    expect(detail).toBeTruthy();

    // 같은 토큰, 같은 굵기.
    expect(detail).toMatch(/font-size:\s*var\(--font-size-heading\)/);
    expect(detail).toMatch(/font-weight:\s*700/);
    expect(heading).toMatch(/font-weight:\s*700/);

    // 히어로 지면 위 흰 글씨는 유지돼야 한다 — 굵기 맞추다 색을 잃지 않았는지.
    expect(detail).toMatch(/color:\s*var\(--static-white\)/);
  });
});
