/**
 * 팀 상세 "참가 중인 경기"의 리그·대회 줄(Task 180 R-1 B) — 서버 응답을 줄로 바꾸는 규칙과, 누가 [참가 선수 관리]를 보는지.
 * 탭·빈 목록·조회 실패는 teams-page.test.tsx 의 "참가 중인 경기" 묶음이 본다.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { v1TeamCompetitionEntriesFixture as fixture } from '@/test/msw/fixtures';
import type { V1TeamCompetitionEntries, V1TeamCompetitionEntry } from '@/types/api';
import { TeamCompetitionEntryList, toCompetitionEntryRows } from './team-competition-entries-section';

const NOW = Date.parse('2026-10-01T00:00:00.000Z');

function entries(items: Partial<V1TeamCompetitionEntry>[], viewerCanManageRoster = true): V1TeamCompetitionEntries {
  return {
    teamId: 'team-1',
    viewerCanManageRoster,
    items: items.map((item, index) => ({ ...fixture.items[0], registrationId: `reg-${index}`, ...item })),
  };
}

function renderList(data: V1TeamCompetitionEntries) {
  return render(<TeamCompetitionEntryList rows={toCompetitionEntryRows(data, NOW)} />);
}

describe('toCompetitionEntryRows', () => {
  it('리그는 리그 상세로, 대회는 대회 상세로 가고 [명단]은 그 신청의 참가 명단 화면으로 바로 간다', () => {
    const [league, cup] = toCompetitionEntryRows(fixture, NOW);
    expect(league).toMatchObject({ kind: 'LEAGUE', href: '/tournaments/league-1', statusLabel: '참가 확정' });
    expect(league.rosterHref).toBe('/tournaments/league-1/registrations/registration-league-1/roster');
    expect(cup).toMatchObject({ kind: 'TOURNAMENT', href: '/tournaments/tournament-1' });
    expect(cup.rosterHref).toBe('/tournaments/tournament-1/registrations/registration-1/roster');
  });

  it('명단 한 마디 — 수정 가능 · 마감 전 날짜 · 막힌 이유(명단 화면과 같은 말)', () => {
    const rows = toCompetitionEntryRows(
      entries([
        { rosterDeadlineAt: null },
        { rosterDeadlineAt: '2026-10-08T14:59:00.000Z' },
        { rosterDeadlineAt: '2026-09-26T14:59:00.000Z', rosterEditable: false, rosterBlockedBy: 'deadline' },
        { rosterEditable: false, rosterBlockedBy: 'locked' },
      ]),
      NOW,
    );
    expect(rows.map((row) => row.rosterNote)).toEqual(['수정 가능', '10월 8일 (목)까지 수정', '제출 마감', '명단 마감']);
  });

  // "내 신청"·대회 상세 카드와 한 기준(rosterStateBadgeLabel) — 멤버에게 "수정 가능"은 못 고치는 사람에게 고친다는 말이다.
  it('멤버의 열린 명단은 "팀장에게 요청" — 대조군: 팀장은 그대로, 실제 마감은 멤버에게도 마감 사유', () => {
    const items = [
      { rosterDeadlineAt: null },
      { rosterDeadlineAt: '2026-10-08T14:59:00.000Z' },
      { rosterDeadlineAt: '2026-09-26T14:59:00.000Z', rosterEditable: false, rosterBlockedBy: 'deadline' as const },
    ];
    const notes = (canManage: boolean) =>
      toCompetitionEntryRows(entries(items, canManage), NOW).map((row) => row.rosterNote);
    expect(notes(false)).toEqual(['팀장에게 요청', '팀장에게 요청', '제출 마감']);
    expect(notes(true)).toEqual(['수정 가능', '10월 8일 (목)까지 수정', '제출 마감']);
  });

  it('일시는 시작~끝 날짜(같으면 하나)로, 장소는 없으면 빈 문자열로 만든다', () => {
    const rows = toCompetitionEntryRows(
      entries([
        { scheduledAt: '2026-11-29T03:00:00.000Z', scheduledEndAt: '2027-01-28T03:00:00.000Z', venue: '강서 체육공원' },
        { scheduledAt: '2026-11-09T03:00:00.000Z', scheduledEndAt: '2026-11-09T09:00:00.000Z', venue: null },
        { scheduledAt: null, scheduledEndAt: null },
      ]),
      NOW,
    );
    expect(rows.map((row) => [row.dateLabel, row.venue])).toEqual([
      ['11월 29일 (일) ~ 1월 28일 (목)', '강서 체육공원'],
      ['11월 9일 (월)', ''],
      ['', ''],
    ]);
  });

  it('끝난 대회·리그(종료·취소, 또는 마지막 날이 오늘(KST) 이전)만 ended 이고 마지막 날 당일은 아직 참가 중이다', () => {
    // NOW = 2026-10-01 09:00 KST.
    const rows = toCompetitionEntryRows(
      entries([
        { status: 'in_progress', scheduledEndAt: '2026-10-20T00:00:00.000Z' },
        { status: 'completed', scheduledEndAt: '2026-10-20T00:00:00.000Z' },
        { status: 'in_progress', scheduledAt: '2026-09-20T00:00:00.000Z', scheduledEndAt: '2026-09-30T14:00:00.000Z' },
        { status: 'in_progress', scheduledAt: '2026-09-20T00:00:00.000Z', scheduledEndAt: '2026-09-30T15:00:00.000Z' },
        { status: 'in_progress', scheduledAt: null, scheduledEndAt: null },
      ]),
      NOW,
    );
    expect(rows.map((row) => row.ended)).toEqual([false, true, true, false, false]);
  });

  it('[참가 선수 관리]는 팀장·매니저이면서 명단을 고칠 수 있을 때만 — 둘 중 하나라도 아니면 [참가 선수 보기]', () => {
    const items = [{ rosterEditable: true }, { rosterEditable: false, rosterBlockedBy: 'deadline' as const }];
    expect(toCompetitionEntryRows(entries(items, true), NOW).map((row) => row.canEdit)).toEqual([true, false]);
    expect(toCompetitionEntryRows(entries(items, false), NOW).map((row) => row.canEdit)).toEqual([false, false]);
  });
});

describe('TeamCompetitionEntryList', () => {
  it('팀장에게 줄마다 신청 상태·선수 수와 [참가 선수 관리]·[참가 선수 보기]를 보인다', () => {
    renderList(fixture);
    const league = screen.getByRole('link', { name: '가을 정규 리그 참가 선수 관리' });
    expect(league).toHaveTextContent('참가 선수 관리');
    expect(screen.getByRole('link', { name: '성수 풋살컵 참가 선수 보기' })).toHaveTextContent('참가 선수 보기');
    const row = league.closest('li') as HTMLElement;
    expect(within(row).getByText('참가 확정')).toBeInTheDocument();
    expect(within(row).getByText(/선수 10명 · 수정 가능/)).toBeInTheDocument();
  });

  it('팀원에게는 [참가 선수 보기]만 보인다', () => {
    renderList({ ...fixture, viewerCanManageRoster: false });
    expect(screen.queryByRole('link', { name: /참가 선수 관리/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /참가 선수 보기$/ })).toHaveLength(2);
  });

  it('5개까지만 보이고 나머지는 [자세히 보기 (+N)]로 펼친다(팀 상세 참가 중인 경기와 같은 규칙)', () => {
    renderList(entries(Array.from({ length: 6 }, () => ({}))));
    expect(screen.getAllByRole('link', { name: /참가 선수 관리$/ })).toHaveLength(5);

    fireEvent.click(screen.getByRole('button', { name: '자세히 보기 (+1)' }));
    expect(screen.getAllByRole('link', { name: /참가 선수 관리$/ })).toHaveLength(6);
    expect(screen.getByRole('button', { name: '접기' })).toHaveAttribute('aria-expanded', 'true');
  });
});
