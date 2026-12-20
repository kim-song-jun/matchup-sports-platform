'use client';

import { ErrorState } from '@/components/v1-ui/primitives';
import { extractErrorMessage } from '@/lib/error-message';
import { usePublicMatch } from '@/components/public-game-records/use-public-game-records';
import { MatchDetailContent } from '@/components/public-game-records/match-detail-content';
import { AttestRequestsSection } from '@/components/public-game-records/attest-requests';
import { ClaimMyRecordSection } from '@/components/public-game-records/claim-my-record';
import { TournamentInquirySection } from '@/components/tournaments/tournament-inquiry-section';
import { MatchTeamRosterCard } from '@/components/game-roster/match-team-roster-card';
import { ScoreboardEntryButton } from '@/components/scoreboard/scoreboard-entry';
import { useMyMatchRosterTeam } from '@/components/game-roster/use-my-match-roster-team';
import type { PublicMatchDetail } from '@/components/public-game-records/types';

function MatchSkeleton() {
  return (
    <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="tm-skeleton" style={{ height: 140, borderRadius: 'var(--radius-control)' }} />
      <div className="tm-skeleton" style={{ height: 180, borderRadius: 'var(--radius-control)' }} />
    </div>
  );
}

/** 공개 경기 기록 화면. 히든/존재하지 않는 픽스처를 같은 404로 처리하는 계약을
 * 부모 page.tsx 의 notFound() 가 지고, public-game-records.test.tsx 가 고정한다. */
export function MatchPageClient({
  tournamentId,
  fixtureId,
  seed,
}: {
  tournamentId: string;
  fixtureId: string;
  seed?: PublicMatchDetail | null;
}) {
  const { data, isPending, isError, error, refetch } = usePublicMatch(tournamentId, fixtureId, { seed });
  // 참가팀 팀원에게만 "우리 팀 출전" 카드가 뜬다.
  const rosterTeam = useMyMatchRosterTeam({
    teamIds: [data?.home?.teamId ?? null, data?.away?.teamId ?? null],
    gameId: data?.gameId ?? null,
    // 4강·결승처럼 두 자리 모두 아직 팀이 없는 경기는 명단이 없다 — 내 팀마다 명단을 부르면 404 만 쌓인다.
    sidesUnassigned: data !== undefined && data.home === null && data.away === null,
  });

  // isPending — 서버 렌더에서 isLoading 은 false 라 오류 분기로 떨어진다(대회 상세와 같다).
  if (isPending) {
    return (
              <MatchSkeleton />
      );
  }

  if (isError || !data) {
    const msg = extractErrorMessage(error, '경기 정보를 찾을 수 없어요.');
    return (
              <div style={{ padding: '0 16px 40px' }}>
          <ErrorState message={msg} onRetry={() => void refetch()} />
        </div>
      );
  }

  return (
    <>
      <MatchDetailContent
        data={data}
        headerAction={
          data.status !== 'cancelled' ? (
            <ScoreboardEntryButton tournamentId={tournamentId} defaultField={data.fieldName ?? null} variant="compact" />
          ) : undefined
        }
        afterHeader={<MatchTeamRosterCard team={rosterTeam} showRegistrationRosterEntry={false} />}
      />
      <div style={{ padding: '0 16px' }}>
        {/* 기록 연결 승인함 (attest UI C안): 다른 참가자의 연결 신청을 확인·승인하는
            반대쪽 절반. 신청 알림의 착지 화면이기도 하다 — 요청이 있을 때만 보인다. */}
        <AttestRequestsSection gameId={data.gameId} />
        {/* Task 154 P0-5: 라인업에 이름만 있고 계정 연결이 안 된 선수가 자기 기록을
            가져오는 입구. [P1-d] 예전에는 라인업 관리 CTA 아래에 뒀는데 그 CTA 가
            사라졌다(경기별 라인업 화면 제거) -- 이제는 경기 기록 바로 아래이고,
            "명단을 보고 내가 없네를 깨달은 직후"라는 자리 자체는 그대로다. */}
        {data.status === 'live' || data.status === 'ended' ? <ClaimMyRecordSection tournamentId={tournamentId} fixtureId={fixtureId} /> : null}
        <TournamentInquirySection
          tournamentId={tournamentId}
          tournamentTitle={data.tournamentTitle}
          relatedType="team_match"
          relatedId={fixtureId}
          targetLabel="경기"
        />
      </div>
    </>
  );
}
