import type { V1TeamUpcomingGame } from '@/hooks/use-v1-api';
import { formatTournamentDateRangeShort, formatTournamentDateTimeShort } from '@/lib/date-utils';
import type { V1MyTeamMatch, V1TeamCompetitionEntries } from '@/types/api';
import { toCompetitionEntryRows } from './team-competition-entries-section';

/**
 * 경기 관리 탭(팀장·매니저) — 신청한 대회·리그와 친선 매치를 한 목록에 모아 처리할 일 / 진행·예정 / 지난 경기로 가르고
 * 줄마다 다음 행동 하나를 정한다. 목록 응답에 없는 숫자(신청 팀 수·결과 제출 여부)는 만들어 내지 않는다.
 */
export type GameManageKind = '대회' | '리그' | '매치';
export type GameManageSection = 'todo' | 'active' | 'past';

export type GameManageRow = {
  key: string;
  kind: GameManageKind;
  section: GameManageSection;
  title: string;
  /** 제목 옆 상태 알약. 정상으로 끝난 경기는 없다 — 셋째 줄의 "종료"가 말한다. */
  status: { label: string; badgeClass: string } | null;
  dateLabel: string;
  note: string;
  /** 줄을 누르면 가는 화면. */
  href: string;
  /** 줄 오른쪽 버튼 하나. */
  action: { label: string; href: string };
  /** 경기 날짜(ms). 정해지지 않았으면 null — 묶음 맨 아래로 간다. */
  startsAt: number | null;
  /** 처리할 일의 마감(ms). 없으면 경기 날짜로 줄을 세운다. */
  dueAt: number | null;
};

const toMs = (value: string | null | undefined): number | null => {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? null : ms;
};
const note = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');

/** 대회·리그에서 팀이 직접 할 일은 입금뿐이다 — 나머지 상태는 운영진 차례이거나 이미 확정됐다. */
export function toCompetitionManageRows(teamId: string, entries: V1TeamCompetitionEntries, now: Date): GameManageRow[] {
  const byId = new Map(entries.items.map((entry) => [entry.registrationId, entry]));
  return toCompetitionEntryRows(entries, now.getTime()).map((row): GameManageRow => {
    const entry = byId.get(row.key);
    const kind = row.kind === 'LEAGUE' ? '리그' : '대회';
    const href = `/teams/${encodeURIComponent(teamId)}/competition-entries/${encodeURIComponent(row.key)}`;
    const needsPayment = entry?.registrationStatus === 'awaiting_payment';
    const finished = row.ended && entry?.registrationStatus === 'confirmed';
    return {
      key: `entry-${row.key}`,
      kind,
      section: row.ended ? 'past' : needsPayment ? 'todo' : 'active',
      title: row.title,
      status: finished ? null : { label: row.statusLabel, badgeClass: row.badgeClass },
      dateLabel: formatTournamentDateRangeShort(entry?.scheduledAt ?? null, entry?.scheduledEndAt ?? null) ?? '일정 미정',
      note: note(kind, finished ? '종료' : null, `선수 ${row.playerCount}명`, row.ended ? null : row.rosterNote),
      href,
      action: row.ended
        ? { label: `${kind} 보기`, href: row.href }
        : needsPayment
          ? { label: '신청 정보', href: `${href}?tab=info` }
          : { label: '참가 명단', href },
      startsAt: toMs(entry?.scheduledAt),
      dueAt: toMs(entry?.rosterDeadlineAt),
    };
  });
}

/** 리그 대진·거절·철회·취소 신청은 관리 대상이 아니다. */
function isManageable(match: V1MyTeamMatch): boolean {
  if (match.league) return false;
  return match.relation === 'host_team' || match.relation === 'created_by_me' || match.relation === 'requested' || match.relation === 'approved';
}

export function toMatchManageRows({ matches, upcomingGames, now }: {
  matches: readonly V1MyTeamMatch[];
  /** 팀 경기 목록 — 다가오는 친선의 참석 명단 상태(`lineupState`)만 읽는다. */
  upcomingGames: readonly V1TeamUpcomingGame[];
  now: Date;
}): GameManageRow[] {
  const lineupByMatch = new Map<string, V1TeamUpcomingGame['lineupState']>();
  for (const game of upcomingGames) {
    if (game.teamMatchId && game.competitionKind === 'FRIENDLY') lineupByMatch.set(game.teamMatchId, game.lineupState);
  }
  return matches.filter(isManageable).map((match): GameManageRow => {
    const href = `/team-matches/${encodeURIComponent(match.teamMatchId)}`;
    const status = match.displayState ?? match.status;
    const startsAt = toMs(match.startsAt);
    const started = startsAt !== null && startsAt <= now.getTime();
    const hosting = match.relation === 'host_team' || match.relation === 'created_by_me';
    const requested = match.relation === 'requested';
    const base = {
      key: `match-${match.teamMatchId}`, kind: '매치' as const, title: match.title, href, startsAt, dueAt: null,
      dateLabel: formatTournamentDateTimeShort(match.startsAt) ?? '일시 미정',
    };
    const who = note('매치', hosting ? '우리 팀이 열었어요' : requested ? '신청 결과를 기다려요' : '신청해서 확정됐어요');

    if (status === 'completed') {
      return { ...base, section: 'past', status: null, note: note('매치', '종료'), action: { label: '결과 보기', href: `${href}/result` } };
    }
    if (status === 'matched') {
      if (started) {
        // 이 목록에는 경기 길이·종료 시각이 없어 "진행 중"과 "끝남"을 가를 수 없다(서버 `isLive` 도 시작 뒤 completed 전까지 계속 true).
        // 그래서 "끝났다"고 단정하지 않고, 시작 뒤부터 열려 있는 기록·결과 화면으로 가는 길만 연다 — 호스트는 경기 기록(결과 보내기),
        // 상대팀은 제출된 결과 확인. 팀 매치 상세의 matched 단계 문구(경기 기록 보기)와 같은 말을 쓴다.
        return {
          ...base, section: 'todo', note: who, status: { label: '결과 입력 가능', badgeClass: 'tm-badge-orange' },
          action: hosting ? { label: '경기 기록', href: `${href}/result` } : { label: '결과 확인', href: `${href}/result/approval` },
        };
      }
      const lineup = lineupByMatch.get(match.teamMatchId);
      // 명단 상태를 모르면(팀 경기 목록이 로딩 중이거나 실패했거나 목록에 없음) 제출된 것처럼 보이지 않게 중립 문구로 둔다.
      const lineupStatus = lineup === 'MISSING'
        ? { label: '명단 미제출', badgeClass: 'tm-badge-orange' }
        : lineup === 'DONE'
          ? { label: '명단 제출', badgeClass: 'tm-badge-green' }
          : lineup === 'DRAFT'
            ? { label: '명단 작성 중', badgeClass: 'tm-badge-blue' }
            : { label: '명단 확인', badgeClass: 'tm-badge-grey' };
      return {
        ...base, section: lineup === 'MISSING' ? 'todo' : 'active', note: who, status: lineupStatus,
        action: { label: '참석 명단', href: `${href}/lineup` },
      };
    }
    if ((status === 'recruiting' || status === 'closed') && !started) {
      const closed = status === 'closed';
      return {
        ...base, section: 'active', note: who,
        status: { label: requested ? '신청 중' : closed ? '모집 마감' : '모집 중', badgeClass: closed ? 'tm-badge-grey' : 'tm-badge-blue' },
        // 신청을 받고 고르는 건 열 수 있는 팀장·매니저의 몫이다 — 내려준 관리 경로가 없으면 매치 상세만 연다.
        action: hosting && match.manageRoute
          ? { label: '신청 확인', href: match.manageRoute }
          : { label: requested ? '신청 보기' : '매치 보기', href },
      };
    }
    return { ...base, section: 'past', status: { label: '마감', badgeClass: 'tm-badge-grey' }, note: '매치', action: { label: '매치 보기', href } };
  });
}

/** 처리할 일은 마감(없으면 경기 날짜) 빠른 순, 진행·예정은 시작 빠른 순, 지난 경기는 최근 순. 날짜가 없는 줄은 맨 아래. */
export function groupGameManageRows(rows: readonly GameManageRow[]): Record<GameManageSection, GameManageRow[]> {
  const sorted = (section: GameManageSection, at: (row: GameManageRow) => number | null, direction: 1 | -1) =>
    rows.filter((row) => row.section === section).sort((a, b) => {
      const [x, y] = [at(a), at(b)];
      if (x === null || y === null) return Number(x === null) - Number(y === null);
      return (x - y) * direction;
    });
  return {
    todo: sorted('todo', (row) => row.dueAt ?? row.startsAt, 1),
    active: sorted('active', (row) => row.startsAt, 1),
    past: sorted('past', (row) => row.startsAt, -1),
  };
}
