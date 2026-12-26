/**
 * 웨이브 1 감사(2026-09-04)에서 인증 안내 7종이 전부 같은 문구의 "안내" 카드로 가운데를 채우고
 * 그래픽은 0장이었다. 카드는 삭제하고 그래픽 슬롯이 그 자리를 맡는다 — 카드가 되살아나거나
 * 그래픽이 빠지면 여기서 잡는다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPendingEmailLink, savePendingEmailLink } from '@/lib/pending-email-link';
import { peekPendingSocialLink, savePendingSocialLink } from '@/lib/pending-social-link';
import { AuthExceptionPageView, LoginPageView, SignupCompletePageView } from './auth-page';
import { getAuthExceptionViewModel, getLoginViewModel, getSignupCompleteViewModel } from './auth.view-model';

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

// 로그인 화면의 Apple·카카오 버튼이 세션 캐시를 비우려고 QueryClient 를 읽는다.
const renderWithClient = (ui: ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

const srcOf = (img: Element) => decodeURIComponent(img.getAttribute('src') ?? '');

describe('인증 안내 화면', () => {
  it('"안내" 카드 대신 auth-notice 그래픽을 타이틀 위에 그린다', () => {
    const { container } = render(<AuthExceptionPageView model={getAuthExceptionViewModel('blocked')} />);
    expect(screen.queryByText('입력하신 정보는 안전하게 유지돼요. 다시 시도해 주세요.')).not.toBeInTheDocument();
    expect(container.querySelector('.tm-auth-exception-card')).toBeNull();
    const imgs = [...container.querySelectorAll('img.tm-auth-illustration')].filter((img) => srcOf(img).includes('/illustrations/auth-notice-640.webp'));
    // 모바일 슬롯(카드 안, 데스크톱에서 숨김) + 데스크톱 스테이지 한 벌씩
    expect(imgs).toHaveLength(2);
    expect(imgs.some((img) => img.classList.contains('tm-hide-desktop'))).toBe(true);
    expect(imgs.some((img) => img.classList.contains('tm-auth-stage-illustration'))).toBe(true);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('현재 계정은 이용할 수 없어요');
  });

  it('동의 취소 화면은 원인과 결과만 한 줄로 말한다', () => {
    render(<AuthExceptionPageView model={getAuthExceptionViewModel('provider-denied')} />);
    expect(screen.getByText('동의가 취소돼 가입되지 않았어요. 다시 시도해 주세요.')).toBeInTheDocument();
    expect(screen.queryByText(/같은 방법 또는 다른 로그인으로/)).not.toBeInTheDocument();
  });

  it('이용이 제한된 계정 화면의 고객센터 문의는 문의 화면으로 가는 링크다', () => {
    render(<AuthExceptionPageView model={getAuthExceptionViewModel('blocked')} />);
    expect(screen.getByRole('link', { name: '고객센터 문의' })).toHaveAttribute('href', '/contact');
    expect(screen.queryByRole('button', { name: '고객센터 문의' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '로그인으로 돌아가기' })).toHaveAttribute('href', '/login');
  });
});

vi.mock('next/navigation', () => ({
  // AppleLoginButton 이 훅을 조건 없이 호출하므로(훅 규칙) 라우터가 마운트돼 있어야 한다.
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));

describe('로그인 화면', () => {
  it('로고 원 대신 auth-welcome 그래픽을 쓰고 두 진입 CTA를 유지한다', () => {
    const { container } = renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);
    expect(container.querySelector('.tm-auth-logo')).toBeNull();
    expect([...container.querySelectorAll('img.tm-auth-illustration')].some((img) => srcOf(img).includes('auth-welcome-640.webp'))).toBe(true);
    expect(screen.getByRole('link', { name: '이메일로 로그인' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '로그인 없이 둘러보기 ›' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '사업자 정보' })).toHaveAttribute('href', '/landing#business-info');
    expect(screen.queryByRole('region', { name: '사업자 정보' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '개인정보 처리방침' }).closest('p'))
      .toHaveTextContent(/^이용약관 · 개인정보 처리방침$/);
    expect(screen.getByRole('link', { name: '이용약관' })).toHaveAttribute('href', '/terms?document=terms');
    expect(screen.getByRole('link', { name: '개인정보 처리방침' })).toHaveAttribute('href', '/terms?document=privacy');
    expect(screen.queryByText(/동의하는 것으로 간주돼요/)).not.toBeInTheDocument();
  });

  it('하단 링크는 글자 크기는 그대로 두고 누를 영역만 44px 로 넓힌다', () => {
    renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);

    for (const name of ['회원가입', '이용약관', '개인정보 처리방침']) {
      expect(screen.getByRole('link', { name })).toHaveClass('tm-tap-44');
    }
  });

  it('돌아갈 곳이 있는 로그인 화면의 회원가입 링크는 그 곳을 들고 간다', () => {
    renderWithClient(<LoginPageView model={getLoginViewModel('/tournaments/t1/my')} />);

    expect(screen.getByRole('link', { name: '회원가입' })).toHaveAttribute('href', '/terms?mode=signup&redirect=%2Ftournaments%2Ft1%2Fmy');
  });

  // 제목 「같이 뛸 사람을 한 번에 찾아요」 밑에 장점 세 줄을 되풀이하지 않는다 — 소개 페이지와 어긋나는 약속도 함께 사라진다.
  it('제목 아래에 장점 나열을 그리지 않는다', () => {
    const { container } = renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);
    expect(container.querySelector('.tm-auth-features')).toBeNull();
    expect(screen.queryByText(/매치를 추천받아요/)).not.toBeInTheDocument();
    expect(screen.queryByText(/다른 팀과 경기를 잡아요/)).not.toBeInTheDocument();
    expect(screen.queryByText(/기록을 쌓아요/)).not.toBeInTheDocument();
  });

  /**
   * App Store 심사 가이드라인 4.8 이 요구하는 "동등한 선택지" 는 배치로도 보여야 한다 —
   * 소셜 로그인이 위, 이메일이 아래. 순서가 뒤집히면 Apple 이 권장하는 배치가 아니게 된다.
   */
  it('소셜 로그인을 이메일 진입보다 위에 둔다', () => {
    const { container } = renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);
    const providerGroup = container.querySelector('.tm-auth-provider-group');
    const emailLink = screen.getByRole('link', { name: '이메일로 로그인' });

    expect(providerGroup).not.toBeNull();
    expect(providerGroup!.compareDocumentPosition(emailLink) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();
  });

  describe('대기 연결 토큰 안내', () => {
    afterEach(() => window.sessionStorage.clear());

    it('토큰이 있으면 소셜 로그인 버튼 위에 연결 안내와 연결 안 하기를 보여 준다', async () => {
      savePendingSocialLink({ next: 'sign_in_then_link', provider: 'kakao', linkToken: 'link-token-1', linkTokenExpiresInSeconds: 600 });
      const { container } = renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);
      const notice = await screen.findByText(/로그인하면 카카오 로그인이 연결돼요/);
      expect(notice.compareDocumentPosition(container.querySelector('.tm-auth-provider-group')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      screen.getByRole('button', { name: '연결 안 하기' }).click();
      await vi.waitFor(() => expect(peekPendingSocialLink()).toBeNull());
    });

    it('토큰이 없으면 평소 로그인 화면 그대로다', () => {
      renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);
      expect(screen.queryByText(/로그인이 연결돼요/)).not.toBeInTheDocument();
    });

    it('이메일 연결 뜻을 보관해 뒀다면 소셜 로그인 버튼 위에 이어 가기 안내와 연결 안 하기를 보여 준다', async () => {
      savePendingEmailLink({ email: 'typed@example.com' });
      const { container } = renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);
      const notice = await screen.findByText(/typed@example\.com 연결을 이어서 도와요/);
      expect(notice.compareDocumentPosition(container.querySelector('.tm-auth-provider-group')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '연결 안 하기' }));
      expect(readPendingEmailLink()).toBeNull();
    });
  });

  /** 브라우저에는 브리지가 없으므로 Apple 버튼이 그려지지 않는다. */
  it('브리지가 없는 브라우저에서는 Apple 버튼을 그리지 않는다', () => {
    renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);
    expect(screen.queryByRole('button', { name: 'Apple로 계속하기' })).toBeNull();
  });

  describe('소셜 로그인 버튼', () => {
    const configureKakao = () => {
      vi.stubEnv('NEXT_PUBLIC_KAKAO_CLIENT_ID', 'kakao-rest-key');
      vi.stubEnv('NEXT_PUBLIC_KAKAO_REDIRECT_URI', 'https://teameet.test/callback/kakao');
    };
    const unconfigureKakao = () => {
      vi.stubEnv('NEXT_PUBLIC_KAKAO_CLIENT_ID', '');
      vi.stubEnv('NEXT_PUBLIC_KAKAO_REDIRECT_URI', '');
    };

    afterEach(() => {
      vi.unstubAllEnvs();
      delete window.TeameetNative;
    });

    it('브라우저: 카카오가 심볼과 문구를 단 전체 폭 버튼이고, 네이버는 버튼도 안내 줄도 없다', () => {
      configureKakao();
      const { container } = renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);

      const kakao = screen.getByRole('button', { name: '카카오 로그인' });
      expect(kakao).toHaveClass('tm-btn', 'tm-btn-lg', 'tm-btn-block', 'tm-auth-kakao', 'tm-pressable');
      expect(kakao).not.toHaveClass('tm-btn-outline');
      expect(kakao.getAttribute('style')).toBeNull();
      expect(kakao.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(screen.queryByRole('button', { name: /네이버/ })).toBeNull();
      expect(container.querySelector('.tm-auth-provider-row')).toBeNull();
      expect(screen.queryByText(/준비 중이에요/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Apple로 계속하기' })).toBeNull();
    });

    it('앱: Apple 이 카카오보다 위에 놓이고 두 버튼 모두 전체 폭이다', async () => {
      configureKakao();
      window.TeameetNative = { supports: ['sign-in-with-apple'], postMessage: vi.fn() };
      renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);

      const apple = await screen.findByRole('button', { name: 'Apple로 계속하기' });
      const kakao = screen.getByRole('button', { name: '카카오 로그인' });
      expect(apple).toHaveClass('tm-btn-block');
      expect(kakao).toHaveClass('tm-btn-block');
      expect(apple.compareDocumentPosition(kakao) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('카카오 로그인 설정이 없는 빌드: 카카오 버튼이 스스로 「준비 중」을 알리고 안내 줄은 따로 없다', () => {
      unconfigureKakao();
      renderWithClient(<LoginPageView model={getLoginViewModel(null)} />);

      const kakao = screen.getByRole('button', { name: '카카오 로그인 (준비 중)' });
      expect(kakao).toBeDisabled();
      expect(kakao).toHaveClass('tm-btn-block', 'tm-auth-kakao');
      expect(kakao.getAttribute('style')).toBeNull();
      expect(screen.queryByRole('button', { name: '카카오 로그인' })).toBeNull();
      expect(screen.queryByText(/로그인은 준비 중이에요/)).toBeNull();
    });
  });
});

describe('가입 완료 화면', () => {
  it('체크 아이콘 대신 journey-done 그래픽을 그리고 완료 카드는 유지한다', () => {
    const { container } = render(<SignupCompletePageView model={getSignupCompleteViewModel()} />);
    expect(container.querySelector('.tm-auth-complete-icon')).toBeNull();
    expect([...container.querySelectorAll('img.tm-auth-illustration')].some((img) => srcOf(img).includes('journey-done-640.webp'))).toBe(true);
    expect(container.querySelectorAll('.tm-auth-step-card').length).toBeGreaterThan(0);
  });
});
