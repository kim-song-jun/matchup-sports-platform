import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import { TournamentInquirySection } from './tournament-inquiry-section';

const hookMocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  push: vi.fn(),
  refetch: vi.fn(),
  authMode: 'guest',
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: hookMocks.push }),
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1CreateInquiry: () => ({ mutate: hookMocks.mutate, isPending: false }),
}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1AuthMe: () => ({
    data: hookMocks.authMode === 'authenticated'
      ? {
          user: { id: 'user-1', email: 'member@example.com', onboardingStatus: 'completed' },
          profile: { displayName: '알파 사용자' },
        }
      : undefined,
    isPending: hookMocks.authMode === 'checking',
    isFetching: hookMocks.authMode === 'checking',
    isError: hookMocks.authMode === 'guest' || hookMocks.authMode === 'error',
    error: hookMocks.authMode === 'guest'
      ? new V1ApiError({
          status: 'error',
          statusCode: 401,
          code: 'UNAUTHENTICATED',
          message: '로그인이 필요합니다.',
          timestamp: '2026-07-29T00:00:00.000Z',
        })
      : hookMocks.authMode === 'error'
        ? new Error('network unavailable')
        : null,
    refetch: hookMocks.refetch,
  }),
}));

function renderSection() {
  render(<TournamentInquirySection tournamentId="tournament-1" tournamentTitle="알파 풋살 컵" />);
}

function openModal() {
  renderSection();
  fireEvent.click(screen.getByRole('button', { name: '문의하기' }));
}

describe('TournamentInquirySection', () => {
  it('리그의 문의 영역과 모달 제목도 리그로 표시한다', () => {
    hookMocks.authMode = 'authenticated';
    render(<TournamentInquirySection tournamentId="tournament-1" tournamentTitle="테스트 리그" targetLabel="리그" />);
    expect(screen.getByRole('region', { name: '리그 문의' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '문의하기' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('리그 문의하기');
  });

  it('로그인 안내 한 줄은 로그인 전 방문자에게만 보인다', () => {
    hookMocks.authMode = 'guest';
    const { unmount } = render(<TournamentInquirySection tournamentId="tournament-1" tournamentTitle="알파 풋살 컵" />);
    expect(screen.getByText('로그인하면 문의할 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByText(/회원가입 후 로그인한 사용자만/)).not.toBeInTheDocument();
    unmount();

    hookMocks.authMode = 'authenticated';
    render(<TournamentInquirySection tournamentId="tournament-1" tournamentTitle="알파 풋살 컵" />);
    expect(screen.queryByText('로그인하면 문의할 수 있어요.')).not.toBeInTheDocument();
  });

  beforeEach(() => {
    hookMocks.mutate.mockClear();
    hookMocks.push.mockClear();
    hookMocks.refetch.mockClear();
    hookMocks.authMode = 'guest';
  });

  it('로그인 회원은 일반 문의와 같은 계정 기반 폼으로 대회 문의를 제출한다', () => {
    hookMocks.authMode = 'authenticated';
    openModal();

    expect(screen.getByText('알파 사용자')).toBeInTheDocument();
    expect(screen.getByText('member@example.com 계정으로 답변이 연결돼요.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/^이메일/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^전화번호/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '문의 유형' }));
    fireEvent.click(screen.getByRole('option', { name: '결제·환불' }));
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '참가비 관련 문의' } });
    fireEvent.change(screen.getByLabelText('내용'), { target: { value: '환불 규정이 궁금합니다.' } });
    fireEvent.click(screen.getByRole('button', { name: '문의 접수' }));

    expect(hookMocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'payment_refund',
        title: '[결제·환불] 참가비 관련 문의',
        relatedType: 'tournament',
        relatedId: 'tournament-1',
      }),
      expect.any(Object),
    );
  });

  it('경기 결과 화면은 기존 문의 폼에 match 관련 대상을 전달한다', () => {
    hookMocks.authMode = 'authenticated';
    render(
      <TournamentInquirySection
        tournamentId="tournament-1"
        tournamentTitle="알파 풋살 컵"
        relatedType="team_match"
        relatedId="fixture-1"
        targetLabel="경기"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '문의하기' }));
    expect(screen.getByRole('heading', { name: '경기 문의하기' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '문의 유형' })).toHaveTextContent('경기 결과 정정');
    expect(screen.getByRole('combobox', { name: '문의 유형' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '기록 정정 문의' } });
    fireEvent.change(screen.getByLabelText('내용'), { target: { value: '이 경기 기록을 확인해 주세요.' } });
    fireEvent.click(screen.getByRole('button', { name: '문의 접수' }));

    expect(hookMocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ relatedType: 'team_match', relatedId: 'fixture-1', title: '[경기 결과 정정] 기록 정정 문의' }),
      expect.any(Object),
    );
  });

  it('비회원은 문의 폼 대신 로그인으로 이동하며 현재 대회 경로를 복귀 경로로 유지한다', () => {
    window.history.replaceState({}, '', '/tournaments/tournament-1');
    renderSection();

    fireEvent.click(screen.getByRole('button', { name: '로그인 후 문의하기' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(hookMocks.push).toHaveBeenCalledWith(
      '/login?redirect=%2Ftournaments%2Ftournament-1',
    );
  });

  it('협찬 문의 링크는 비회원·회원 모두 로그인 없이 /contact#hosting 으로 이동한다', () => {
    hookMocks.authMode = 'guest';
    renderSection();
    expect(screen.getByRole('heading', { name: '대회 · 협찬 문의' })).toBeInTheDocument();
    const sponsorLink = screen.getByRole('link', { name: '협찬 문의' });
    expect(sponsorLink).toHaveAttribute('href', '/contact#hosting');
  });

  it('경기 결과 화면(targetLabel="경기")에는 협찬 문의 UI를 노출하지 않는다', () => {
    hookMocks.authMode = 'guest';
    render(
      <TournamentInquirySection
        tournamentId="tournament-1"
        tournamentTitle="알파 풋살 컵"
        relatedType="team_match"
        relatedId="fixture-1"
        targetLabel="경기"
      />,
    );
    expect(screen.queryByRole('heading', { name: /협찬 문의/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '협찬 문의' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '로그인 후 문의하기' })).toBeInTheDocument();
  });

  it('하단에 하드코딩된 인스타그램과 이메일 문의 연락처를 제공한다', () => {
    renderSection();

    expect(screen.getByRole('link', { name: /인스타그램.*@teameet_official/ })).toHaveAttribute(
      'href',
      'https://www.instagram.com/teameet_official/',
    );
    expect(screen.getByRole('link', { name: /이메일.*teameetsports@naver\.com/ })).toHaveAttribute(
      'href',
      'mailto:teameetsports@naver.com',
    );
  });

  it('계정 확인 중이거나 일시 오류가 있으면 문의 진입을 막는다', () => {
    hookMocks.authMode = 'checking';
    const { unmount } = render(<TournamentInquirySection tournamentId="tournament-1" tournamentTitle="알파 풋살 컵" />);
    expect(screen.getByRole('button', { name: '로그인 확인 중...' })).toBeDisabled();
    unmount();

    hookMocks.authMode = 'error';
    renderSection();
    expect(screen.getByRole('button', { name: '문의하기' })).toBeDisabled();
  });
});
