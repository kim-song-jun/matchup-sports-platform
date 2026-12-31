import { describe, expect, it } from 'vitest';
import type { V1TournamentStatus } from '@/types/api';
import { buildTournamentNav, type TournamentNavInput } from './tournament-nav-model';

const input = (overrides: Partial<TournamentNavInput> = {}): TournamentNavInput => ({
  id: 'tournament-1',
  status: 'open',
  staffSurface: false,
  restricted: false,
  localPopups: false,
  ...overrides,
});

const moreOf = (value: TournamentNavInput) =>
  buildTournamentNav(value).more.map((group) => [group.label, group.items.map((item) => item.slug)]);

describe('buildTournamentNav', () => {
  it.each(['draft', 'open', 'closed', 'in_progress', 'completed', 'cancelled'] as V1TournamentStatus[])(
    '%s 상태에서도 고정 6탭 [개요,신청,대진,공지,대회 정보,시상] 과 더보기 묶음이 흔들리지 않는다',
    (status) => {
      const nav = buildTournamentNav(input({ status }));
      expect(nav.tabs.map((tab) => tab.label)).toEqual(['개요', '신청', '대진', '공지', '대회 정보', '시상']);
      expect(nav.tabs.map((tab) => tab.slug)).toEqual(['overview', 'registrations', 'bracket', 'announcements', 'info', 'awards']);
      expect(moreOf(input({ status }))).toEqual([
        ['홍보', ['sponsors', 'campaign', 'popups']],
        ['운영', ['discipline']],
        ['대회 후', ['reviews', 'statistics']],
      ]);
    },
  );

  it('팝업은 전역 팝업 화면으로 가는 외부 주소이고 안내 문구가 붙는다', () => {
    const popup = buildTournamentNav(input()).more[0].items.find((item) => item.slug === 'popups');
    expect(popup?.externalHref).toBe(`/admin/content?tab=popups&targetPath=${encodeURIComponent('/tournaments/tournament-1')}`);
    expect(popup?.externalNote).toBe('전역 팝업 화면으로 이동해요');
  });

  it('스태프 면은 팝업·징계 현황이 없고 빈 묶음은 버린다', () => {
    const staff = input({ staffSurface: true });
    expect(moreOf(staff)).toEqual([
      ['홍보', ['sponsors', 'campaign']],
      ['대회 후', ['reviews', 'statistics']],
    ]);
    expect(moreOf({ ...staff, status: 'in_progress' })).toEqual([
      ['홍보', ['sponsors', 'campaign']],
      ['대회 후', ['reviews', 'statistics']],
    ]);
  });

  it('공개 샘플은 징계 현황이 없고 팝업이 외부 주소 없이 샘플 경로 슬러그다', () => {
    const sample = input({ restricted: true, localPopups: true });
    const groups = buildTournamentNav(sample).more;
    expect(groups.map((group) => group.label)).toEqual(['홍보', '대회 후']);
    const popup = groups[0].items.find((item) => item.slug === 'popups');
    expect(popup).toEqual({ slug: 'popups', label: '팝업' });
  });

  it('건수는 0 이거나 없으면 count 가 없다', () => {
    const counted = buildTournamentNav(input({ counts: { registrations: 3, fixtures: 0, announcements: 12 } })).tabs;
    expect(counted.find((tab) => tab.slug === 'registrations')?.count).toBe(3);
    expect(counted.find((tab) => tab.slug === 'bracket')).not.toHaveProperty('count');
    expect(counted.find((tab) => tab.slug === 'announcements')?.count).toBe(12);
    expect(counted.find((tab) => tab.slug === 'overview')).not.toHaveProperty('count');
    for (const tab of buildTournamentNav(input()).tabs) expect(tab).not.toHaveProperty('count');
  });
});
