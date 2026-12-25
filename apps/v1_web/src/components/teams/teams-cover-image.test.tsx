/**
 * 팀 상단 이미지는 CSS 배경이라 next/image 를 거치지 않는다. 원본 업로드(수 MB)가 아니라
 * 히어로 폭에 맞춘 `/_next/image` 주소로 받는지 — 원본을 직접 넣으면 아래 단언이 깨진다.
 */
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TeamDetailPageView, TeamFormPageView } from './teams-page';
import { getTeamDetailViewModel, getTeamFormViewModel } from './teams.view-model';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1/edit',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const COVER = '/uploads/2026/11/team-cover.png';
const LOGO = '/uploads/2026/11/team-logo.png';

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

/** `url("…")` 를 포함하는 CSS 값에서 첫 최적화 요청의 경로·원본·폭을 읽는다. */
function firstImageRequest(cssValue: string) {
  const quoted = /url\("([^"]+)"\)/.exec(cssValue);
  if (!quoted) throw new Error(`url("…") 가 없어요: ${cssValue}`);
  const url = new URL(quoted[1], 'http://localhost');
  return { pathname: url.pathname, url: url.searchParams.get('url'), w: url.searchParams.get('w') };
}

/**
 * jsdom 은 `background: url(…) center/cover` 단축 속성을 파싱하지 못해 버린다. 서버 렌더 마크업의
 * `style` 속성에는 컴포넌트가 낸 값이 그대로 남으므로 그쪽에서 읽는다.
 */
function renderedStyle(ui: ReactElement, selector: string) {
  const queryClient = new QueryClient();
  const html = renderToStaticMarkup(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.querySelector(selector)?.getAttribute('style') ?? null;
}

describe('팀 상단 이미지', () => {
  it('상세 팀 정보 카드(모바일·데스크톱 두 벌)는 위쪽 배너로 사진을 1200 폭으로 받는다', () => {
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={{ ...base, team: { ...base.team, coverImageUrl: COVER } }} />);

    // 2026-11-26 개편: 어두운 히어로 위 글자 대신 밝은 카드 위 배너 — 글자가 사진 위에 얹히지 않아 그라디언트가 필요 없다.
    const banners = container.querySelectorAll<HTMLElement>('.tm-team-profile-cover');
    expect(banners).toHaveLength(2);
    for (const banner of banners) {
      expect(banner).toHaveAttribute('aria-hidden', 'true');
      expect(firstImageRequest(banner.style.backgroundImage)).toEqual({ pathname: '/_next/image', url: COVER, w: '1200' });
    }
  });

  it('사진이 있으면 사진만 깐다 — 로고 번짐 층은 없다', () => {
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={{ ...base, team: { ...base.team, coverImageUrl: COVER, sportCode: 'soccer' } }} />);

    expect(container.querySelectorAll('.tm-team-profile-cover-photo')).toHaveLength(2);
    expect(container.querySelectorAll('.tm-team-profile-cover-logo')).toHaveLength(0);
    expect(container.querySelectorAll('.tm-team-profile-cover-blur')).toHaveLength(0);
  });

  it.each(['soccer', 'futsal', 'unknown-sport'])(
    '사진이 없으면 종목(%s)과 상관없이 팀 로고를 번지게 깐다 — 종목 색 그라디언트는 없다',
    (sportCode) => {
      const base = getTeamDetailViewModel('default');
      const { container } = render(
        <TeamDetailPageView model={{ ...base, team: { ...base.team, coverImageUrl: null, logoUrl: LOGO, sportCode } }} />,
      );

      const covers = container.querySelectorAll<HTMLElement>('.tm-team-profile-cover');
      expect(covers).toHaveLength(2); // 모바일·데스크톱 두 벌 — 사진이 없어도 같은 헤더 띠가 있다
      covers.forEach((cover) => {
        expect(cover).toHaveClass('tm-team-profile-cover-logo');
        expect(cover.getAttribute('style')).toBeNull();
      });
      const blurs = container.querySelectorAll<HTMLElement>('.tm-team-profile-cover-blur');
      expect(blurs).toHaveLength(2);
      blurs.forEach((blur) => {
        expect(firstImageRequest(blur.style.backgroundImage)).toEqual({ pathname: '/_next/image', url: LOGO, w: '640' });
        expect(blur.style.backgroundImage).not.toContain('gradient');
      });
    },
  );

  it('사진도 저장한 로고도 없으면 팀 id 로 정해지는 기본 로고를 번지게 깐다', () => {
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={{ ...base, team: { ...base.team, coverImageUrl: null, logoUrl: null } }} />);

    const blurs = container.querySelectorAll<HTMLElement>('.tm-team-profile-cover-blur');
    expect(blurs).toHaveLength(2);
    blurs.forEach((blur) => expect(firstImageRequest(blur.style.backgroundImage).pathname).toBe('/_next/image'));
  });

  it('수정 폼의 미리보기도 같은 폭으로 받는다', () => {
    const base = getTeamFormViewModel('edit');
    const style = renderedStyle(<TeamFormPageView model={{ ...base, team: { ...base.team, coverImageUrl: COVER } }} />, '.tm-on-tint[aria-hidden="true"]');

    expect(style).toContain('center/cover');
    expect(firstImageRequest(style!)).toEqual({ pathname: '/_next/image', url: COVER, w: '1200' });
  });
});
