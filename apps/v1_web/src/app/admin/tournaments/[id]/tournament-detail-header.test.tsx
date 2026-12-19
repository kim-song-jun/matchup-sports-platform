import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { installMatchMedia } from '@/test/match-media';
import type { V1TournamentStatus } from '@/types/api';
import { TournamentDetailHeader, type TournamentDetailHeaderProps } from './tournament-detail-header';

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/tournaments/tournament-1/overview' }));

/** 리그 셸이 아직 쓰는 칸별 배치 쪽 props. */
type SlottedHeaderProps = Extract<TournamentDetailHeaderProps, { moreActions: readonly unknown[] }>;

let media: ReturnType<typeof installMatchMedia>;

beforeEach(() => {
  media = installMatchMedia(1024);
});

afterEach(() => {
  media.restore();
  __resetOverlayHistoryForTests();
});

const headerProps = (overrides: Partial<SlottedHeaderProps> = {}): SlottedHeaderProps => ({
  title: '서울 풋살 챔피언십',
  meta: '서울 풋살장 · 2026. 12. 20. · 8팀',
  listHref: '/admin/tournaments',
  statusMenu: <span data-testid="status-menu">칩</span>,
  moreLabel: '리그 더 보기',
  moreActions: [],
  ...overrides,
});

describe('TournamentDetailHeader', () => {
  it('뒤로 링크·대회명(h1)·상태 칩 자리·meta 한 줄을 그린다', () => {
    render(<TournamentDetailHeader {...headerProps()} />);

    expect(screen.getByRole('link', { name: '대회 목록으로' })).toHaveAttribute('href', '/admin/tournaments');
    expect(screen.getByRole('heading', { level: 1, name: '서울 풋살 챔피언십' })).toBeInTheDocument();
    expect(screen.getByTestId('status-menu')).toBeInTheDocument();
    expect(screen.getByText('서울 풋살장 · 2026. 12. 20. · 8팀')).toBeInTheDocument();
  });

  it('현장 운영은 liveOps 가 있을 때만 머리에 있고, reasonLabel 이 있으면 비활성이며 사유가 보인다', () => {
    const { rerender } = render(<TournamentDetailHeader {...headerProps()} />);
    expect(screen.queryByText('현장 운영')).not.toBeInTheDocument();

    rerender(<TournamentDetailHeader {...headerProps({ liveOps: { href: '/admin/live/tournament-1/operations' } })} />);
    expect(screen.getByRole('link', { name: /현장 운영/ })).toHaveAttribute('href', '/admin/live/tournament-1/operations');

    rerender(
      <TournamentDetailHeader
        {...headerProps({ liveOps: { href: '/admin/live/tournament-1/operations', reasonLabel: '스태프 배정이 필요해요' } })}
      />,
    );
    expect(screen.queryByRole('link', { name: /현장 운영/ })).not.toBeInTheDocument();
    const disabled = screen.getByRole('button', { name: /현장 운영/ });
    expect(disabled).toBeDisabled();
    expect(disabled).toHaveTextContent('스태프 배정이 필요해요');
  });

  it('주 버튼은 emphasis 에 따라 primary/secondary 클래스를 가지고 없으면 그리지 않는다', () => {
    const onClick = vi.fn();
    const { rerender } = render(<TournamentDetailHeader {...headerProps()} />);
    expect(screen.queryByRole('button', { name: '접수 시작하기' })).not.toBeInTheDocument();

    rerender(<TournamentDetailHeader {...headerProps({ primaryAction: { label: '접수 시작하기', emphasis: 'primary', busy: false, onClick } })} />);
    const primary = screen.getByRole('button', { name: '접수 시작하기' });
    expect(primary.className).toContain('bg-[var(--blue500)]');
    expect(primary.className).not.toContain('bg-[var(--surface-soft)]');
    fireEvent.click(primary);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<TournamentDetailHeader {...headerProps({ primaryAction: { label: '접수 시작하기', emphasis: 'secondary', busy: false, onClick } })} />);
    expect(screen.getByRole('button', { name: '접수 시작하기' }).className).toContain('bg-[var(--surface-soft)]');

    rerender(<TournamentDetailHeader {...headerProps({ primaryAction: { label: '접수 시작하기', emphasis: 'primary', busy: true, onClick } })} />);
    expect(screen.getByRole('button', { name: '접수 시작하기' })).toBeDisabled();
  });

  it('moreActions 가 비면 ⋯ 가 없고 있으면 메뉴 항목이 열린다', () => {
    const { rerender } = render(<TournamentDetailHeader {...headerProps()} />);
    expect(screen.queryByRole('button', { name: '리그 더 보기' })).not.toBeInTheDocument();

    rerender(
      <TournamentDetailHeader
        {...headerProps({ moreActions: [{ key: 'staff', label: '스태프 배정', href: '/admin/live/tournament-1/staff' }] })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '리그 더 보기' }));

    const menu = screen.getByRole('menu', { name: '리그 더 보기' });
    expect(within(menu).getByRole('menuitem', { name: '스태프 배정' })).toHaveAttribute('href', '/admin/live/tournament-1/staff');
  });

  // jsdom 에는 레이아웃이 없다 — 데스크톱 한 줄에서 오른쪽 묶음을 끝으로 미는 자동 여백(`lg:ml-auto`)이
  // 오른쪽 묶음의 첫 컨트롤 하나에만 있는지로 ⋯ 가 어떤 조합에서도 오른쪽 끝에 서는지 본다.
  describe('오른쪽 묶음 정렬', () => {
    const MORE = [{ key: 'staff', label: '스태프 배정', href: '/admin/live/tournament-1/staff' }];
    const LIVE_OPS = { href: '/admin/live/tournament-1/operations' };
    const PRIMARY = { label: '접수 마감하기', emphasis: 'primary' as const, busy: false, onClick: vi.fn() };

    const pushedRight = (container: HTMLElement) => container.querySelectorAll('[class*="lg:ml-auto"]');

    it.each([
      ['현장 운영·주 버튼 없음(조회 전용·취소됨)', {}, () => screen.getByRole('button', { name: '리그 더 보기' })],
      ['주 버튼만', { primaryAction: PRIMARY }, () => screen.getByRole('button', { name: '접수 마감하기' })],
      ['현장 운영만', { liveOps: LIVE_OPS }, () => screen.getByRole('link', { name: /현장 운영/ })],
      ['현장 운영 비활성(사유)만', { liveOps: { ...LIVE_OPS, reasonLabel: '스태프 배정이 필요해요.' } }, () => screen.getByRole('button', { name: /현장 운영/ })],
      ['현장 운영·주 버튼 모두', { liveOps: LIVE_OPS, primaryAction: PRIMARY }, () => screen.getByRole('link', { name: /현장 운영/ })],
    ] as [string, Partial<SlottedHeaderProps>, () => HTMLElement][])(
      '%s — 자동 여백은 오른쪽 묶음의 첫 컨트롤에 하나만 있다',
      (_name, overrides, firstControl) => {
        const { container } = render(<TournamentDetailHeader {...headerProps({ moreActions: MORE, ...overrides })} />);

        const pushed = pushedRight(container);
        expect(pushed).toHaveLength(1);
        expect(pushed[0].contains(firstControl())).toBe(true);
      },
    );

    it('⋯ 가 없고 주 버튼도 없으면 밀어낼 컨트롤이 없다', () => {
      const { container } = render(<TournamentDetailHeader {...headerProps()} />);
      expect(pushedRight(container)).toHaveLength(0);
    });
  });
});
