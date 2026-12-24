import { describe, expect, it } from 'vitest';
import type { V1TeamUpcomingGame } from '@/hooks/use-v1-api';
import type { V1MyTeamMatch, V1TeamCompetitionEntries, V1TeamCompetitionEntry } from '@/types/api';
import { groupGameManageRows, toCompetitionManageRows, toMatchManageRows } from './team-game-manage';

const NOW = new Date('2026-12-24T03:00:00.000Z');
const match = (overrides: Partial<V1MyTeamMatch>): V1MyTeamMatch => ({
  teamMatchId: 'm', title: '친선', sportName: '풋살', startsAt: '2026-12-27T00:00:00.000Z', status: 'matched', relation: 'host_team',
  manageRoute: '/team-matches/m/applications', detailRoute: '/team-matches/m', ...overrides,
} as V1MyTeamMatch);
const lineup = (lineupState: string) => [{ teamMatchId: 'm', competitionKind: 'FRIENDLY', lineupState }] as unknown as V1TeamUpcomingGame[];
const one = (overrides: Partial<V1MyTeamMatch>, games: V1TeamUpcomingGame[] = []) =>
  toMatchManageRows({ matches: [match(overrides)], upcomingGames: games, now: NOW })[0];

const entry = (overrides: Partial<V1TeamCompetitionEntry>): V1TeamCompetitionEntry => ({
  competitionId: 'c', competitionKind: 'tournament', title: '새해컵', status: 'recruiting', scheduledAt: '2027-01-09T00:00:00.000Z',
  scheduledEndAt: '2027-01-10T00:00:00.000Z', registrationId: 'r', registrationStatus: 'confirmed', playerCount: 11,
  rosterDeadlineAt: null, rosterEditable: true, rosterBlockedBy: null, ...overrides,
} as V1TeamCompetitionEntry);
const entryRow = (overrides: Partial<V1TeamCompetitionEntry>) =>
  toCompetitionManageRows('t1', { teamId: 't1', viewerCanManageRoster: true, items: [entry(overrides)] } as V1TeamCompetitionEntries, NOW)[0];

describe('toMatchManageRows', () => {
  it.each([
    ['끝난 매치는 알약 없이 종료라고만 쓴다', { status: 'completed', startsAt: '2026-12-13T09:00:00.000Z' }, 'past', null, '매치 · 종료', '결과 보기', '/team-matches/m/result'],
    ['시작한 매치를 연 팀은 경기 기록', { startsAt: '2026-12-23T11:00:00.000Z' }, 'todo', '결과 입력 가능', '매치 · 우리 팀이 열었어요', '경기 기록', '/team-matches/m/result'],
    ['시작한 매치의 상대팀은 결과 확인', { startsAt: '2026-12-23T11:00:00.000Z', relation: 'approved' }, 'todo', '결과 입력 가능', '매치 · 신청해서 확정됐어요', '결과 확인', '/team-matches/m/result/approval'],
    ['명단 상태를 모르면 중립 문구', {}, 'active', '명단 확인', '매치 · 우리 팀이 열었어요', '참석 명단', '/team-matches/m/lineup'],
    ['모집 중이면 신청 확인', { status: 'recruiting' }, 'active', '모집 중', '매치 · 우리 팀이 열었어요', '신청 확인', '/team-matches/m/applications'],
    ['관리 경로가 없으면 매치 상세만 연다', { status: 'recruiting', manageRoute: null }, 'active', '모집 중', '매치 · 우리 팀이 열었어요', '매치 보기', '/team-matches/m'],
    ['신청한 매치도 버튼이 있다', { status: 'recruiting', relation: 'requested', manageRoute: null }, 'active', '신청 중', '매치 · 신청 결과를 기다려요', '신청 보기', '/team-matches/m'],
    ['상대를 못 구하고 지난 매치는 마감 알약만', { status: 'recruiting', startsAt: '2026-12-20T00:00:00.000Z' }, 'past', '마감', '매치', '매치 보기', '/team-matches/m'],
  ] as const)('%s', (_name, overrides, section, status, note, label, href) => {
    const row = one(overrides as Partial<V1MyTeamMatch>);
    expect({ section: row.section, status: row.status?.label ?? null, note: row.note, action: row.action }).toEqual({ section, status, note, action: { label, href } });
  });

  it('참석 명단을 안 냈으면 처리할 일이다', () => {
    expect(one({}, lineup('MISSING'))).toMatchObject({ section: 'todo', status: { label: '명단 미제출' } });
    expect(one({}, lineup('DONE'))).toMatchObject({ section: 'active', status: { label: '명단 제출' } });
  });

  it('리그 대진과 거절·철회한 신청은 나오지 않는다', () => {
    const matches = [match({ league: { leagueId: 'l' } as never }), match({ relation: 'rejected' as never }), match({ relation: 'withdrawn' as never })];
    expect(toMatchManageRows({ matches, upcomingGames: [], now: NOW })).toEqual([]);
  });
});

describe('toCompetitionManageRows', () => {
  it('입금 대기만 처리할 일이고 신청 정보로 보낸다', () => {
    expect(entryRow({ registrationStatus: 'awaiting_payment' })).toMatchObject({
      section: 'todo', status: { label: '입금 대기' }, action: { label: '신청 정보', href: '/teams/t1/competition-entries/r?tab=info' },
    });
    for (const registrationStatus of ['submitted', 'payment_checking', 'paid', 'confirmed', 'waitlisted'] as const) {
      expect(entryRow({ registrationStatus }).section).toBe('active');
    }
  });

  it('진행·예정은 참가 명단으로 보내고 선수 수와 명단 안내를 쓴다', () => {
    expect(entryRow({})).toMatchObject({
      kind: '대회', section: 'active', note: '대회 · 선수 11명 · 수정 가능', dateLabel: expect.stringMatching(/^1\/9 \(토\).*1\/10 \(일\)$/),
      action: { label: '참가 명단', href: '/teams/t1/competition-entries/r' },
    });
  });

  it('확정된 채 끝난 대회·리그는 알약 대신 종료, 그 밖의 상태는 알약을 남기고 종료는 안 쓴다', () => {
    const past = { status: 'completed', scheduledAt: '2026-10-17T00:00:00.000Z', scheduledEndAt: null } as const;
    expect(entryRow(past)).toMatchObject({ section: 'past', status: null, note: '대회 · 종료 · 선수 11명', action: { label: '대회 보기' } });
    expect(entryRow({ ...past, competitionKind: 'regular_league' })).toMatchObject({ kind: '리그', action: { label: '리그 보기' } });
    expect(entryRow({ ...past, registrationStatus: 'waitlisted' })).toMatchObject({ status: { label: '대기 중' }, note: '대회 · 선수 11명' });
  });
});

describe('groupGameManageRows', () => {
  it('처리할 일은 마감 빠른 순, 진행·예정은 시작 빠른 순, 지난 경기는 최근 순이고 날짜 없는 줄은 맨 아래다', () => {
    const base = entryRow({});
    const row = (key: string, section: 'todo' | 'active' | 'past', startsAt: number | null, dueAt: number | null = null) => ({ ...base, key, section, startsAt, dueAt });
    const grouped = groupGameManageRows([
      row('t-none', 'todo', null), row('t-late', 'todo', 5), row('t-due', 'todo', 9, 1),
      row('a-none', 'active', null), row('a-2', 'active', 2), row('a-1', 'active', 1),
      row('p-none', 'past', null), row('p-1', 'past', 1), row('p-2', 'past', 2),
    ]);
    const keys = (section: 'todo' | 'active' | 'past') => grouped[section].map((item) => item.key);
    expect(keys('todo')).toEqual(['t-due', 't-late', 't-none']);
    expect(keys('active')).toEqual(['a-1', 'a-2', 'a-none']);
    expect(keys('past')).toEqual(['p-2', 'p-1', 'p-none']);
  });
});
