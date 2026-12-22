import type { V1TeamUpcomingGame } from '@/hooks/use-v1-api';
import type { V1MyTeamMatch } from '@/types/api';

/**
 * 매치 관리(팀 관리 시트) — 친선 매치를 처리할 일 / 예정 / 지난 매치로 가르고 줄마다 다음 행동 하나를 정한다.
 * 내 팀매치 목록(`/me/team-matches`)이 주는 상태·관계와 팀 경기 목록의 명단 상태만으로 가른다.
 * 신청 팀 수·결과 제출 여부처럼 이 목록에 없는 숫자는 만들어 내지 않는다.
 */
export type MatchManagementSection = 'todo' | 'upcoming' | 'past';

export type MatchManagementRow = {
  key: string;
  section: MatchManagementSection;
  title: string;
  startsAt: string;
  /** 줄 오른쪽 상태 알약. */
  status: { label: string; tone: 'blue' | 'green' | 'orange' | 'grey' };
  /** 줄 전체를 누르면 가는 매치 상세. */
  detailHref: string;
  /** 줄마다 하나인 다음 행동. 할 일이 없는 줄은 null. */
  action: { label: string; href: string } | null;
  /** 상대 팀·내 팀 구분 같은 한 줄 설명. */
  note: string | null;
};

type Input = {
  matches: readonly V1MyTeamMatch[];
  /** 팀 경기 목록 — 다가오는 친선의 참석 명단 상태(`lineupState`)만 읽는다. */
  upcomingGames: readonly V1TeamUpcomingGame[];
  now: Date;
};

/** 리그 대진·거절·철회·취소 신청은 매치 관리 대상이 아니다. */
function isManageable(match: V1MyTeamMatch): boolean {
  if (match.league) return false;
  return match.relation === 'host_team' || match.relation === 'created_by_me' || match.relation === 'requested' || match.relation === 'approved';
}

export function toMatchManagementRows({ matches, upcomingGames, now }: Input): MatchManagementRow[] {
  const lineupByMatch = new Map<string, V1TeamUpcomingGame['lineupState']>();
  for (const game of upcomingGames) {
    if (game.teamMatchId && game.competitionKind === 'FRIENDLY') lineupByMatch.set(game.teamMatchId, game.lineupState);
  }
  return matches.filter(isManageable).map((match): MatchManagementRow => {
    const id = encodeURIComponent(match.teamMatchId);
    const status = match.displayState ?? match.status;
    const started = new Date(match.startsAt).getTime() <= now.getTime();
    const hosting = match.relation === 'host_team' || match.relation === 'created_by_me';
    const base = { key: match.teamMatchId, title: match.title, startsAt: match.startsAt, detailHref: `/team-matches/${id}` };
    const note = hosting ? '우리 팀이 연 매치' : match.relation === 'requested' ? '신청 결과를 기다려요' : '신청해서 확정된 매치';

    if (status === 'completed') {
      return {
        ...base, section: 'past', note: null,
        status: { label: '결과 확정', tone: 'grey' },
        action: { label: '결과 보기', href: `/team-matches/${id}/result` },
      };
    }
    if (status === 'matched') {
      if (started) {
        // 이 목록에는 경기 길이·종료 시각이 없어 "진행 중"과 "끝남"을 가를 수 없다(서버 `isLive` 도 시작 뒤 completed 전까지 계속 true).
        // 그래서 "끝났다"고 단정하지 않고, 시작 뒤부터 열려 있는 기록·결과 화면으로 가는 길만 연다 — 호스트는 경기 기록(결과 보내기),
        // 상대팀은 제출된 결과 확인. 팀 매치 상세의 matched 단계 문구(경기 기록 보기)와 같은 말을 쓴다.
        return {
          ...base, section: 'todo', note,
          status: { label: '결과 입력 가능', tone: 'orange' },
          action: hosting
            ? { label: '경기 기록', href: `/team-matches/${id}/result` }
            : { label: '결과 확인', href: `/team-matches/${id}/result/approval` },
        };
      }
      const lineup = lineupByMatch.get(match.teamMatchId);
      if (lineup === 'MISSING') {
        return {
          ...base, section: 'todo', note,
          status: { label: '명단 미제출', tone: 'orange' },
          action: { label: '참석 명단', href: `/team-matches/${id}/lineup` },
        };
      }
      // 명단 상태를 모르면(팀 경기 목록이 로딩 중이거나 실패했거나 목록에 없음) 제출된 것처럼 보이지 않게 중립 문구로 둔다.
      const lineupStatus = lineup === 'DONE'
        ? { label: '명단 제출', tone: 'green' as const }
        : lineup === 'DRAFT'
          ? { label: '명단 작성 중', tone: 'blue' as const }
          : { label: '명단 확인', tone: 'grey' as const };
      return {
        ...base, section: 'upcoming', note,
        status: lineupStatus,
        action: { label: '명단 보기', href: `/team-matches/${id}/lineup` },
      };
    }
    if (status === 'recruiting' || status === 'closed') {
      if (started) {
        return {
          ...base, section: 'past', note: null,
          status: { label: '마감', tone: 'grey' },
          action: null,
        };
      }
      const label = match.relation === 'requested' ? '신청 중' : status === 'closed' ? '모집 마감' : '모집 중';
      return {
        ...base, section: 'upcoming', note,
        status: { label, tone: status === 'closed' ? 'grey' : 'blue' },
        // 신청을 받고 고르는 건 열 수 있는 팀장·매니저의 몫이다 — 내려준 관리 경로가 없으면 버튼도 없다.
        action: hosting && match.manageRoute ? { label: '신청 확인', href: match.manageRoute } : null,
      };
    }
    return {
      ...base, section: 'past', note: null,
      status: { label: '마감', tone: 'grey' },
      action: null,
    };
  });
}

/** 처리할 일은 급한 것(가까운 시작)부터, 예정은 가까운 순, 지난 매치는 최근 순. */
export function groupMatchManagementRows(rows: readonly MatchManagementRow[]): Record<MatchManagementSection, MatchManagementRow[]> {
  const byStart = (a: MatchManagementRow, b: MatchManagementRow) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
  return {
    todo: rows.filter((row) => row.section === 'todo').sort(byStart),
    upcoming: rows.filter((row) => row.section === 'upcoming').sort(byStart),
    past: rows.filter((row) => row.section === 'past').sort((a, b) => byStart(b, a)),
  };
}
