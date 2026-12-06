'use client';

import type { ReactNode } from 'react';
import { Award, ShieldCheck, Trophy } from 'lucide-react';
import { useV1AdminBracket, useV1AdminTournamentPlayers } from '@/hooks/use-v1-api';
import type { V1AdminBracketFixture, V1AdminBracketGroup } from '@/types/api';
import {
  AdminButton,
  AdminEmpty,
  AdminKpiCard,
  AdminRankingCard,
  AdminTableSkeleton,
} from '@/components/admin';
import { extractErrorMessage } from '@/lib/error-message';
import { rosterPersonLabel } from '@/lib/roster-presentation';

export type TournamentScorerStat = {
  key: string;
  playerName: string;
  teamName: string;
  goals: number;
};

export type TournamentTeamStat = {
  key: string;
  teamName: string;
  played: number;
  goalsFor: number;
  goalsAgainst: number;
};

export type TournamentStatistics = {
  scorers: TournamentScorerStat[];
  leastConceded: TournamentTeamStat[];
  mostScored: TournamentTeamStat[];
  completedFixtures: number;
  /**
   * 몰수(FORFEIT)·중단(ABANDONED)으로 끝나 통계 집계에서 제외한 경기 수. 몰수 0:0은
   * "완주해서 무실점"과 같은 사실이 아니고, 중단된 경기의 스코어는 정규시간을 다 채운
   * 경기와 같은 무게로 비교할 수 없다 — 그래서 위 세 랭킹 어디에도 합산하지 않는다.
   * 완전히 화면에서 숨기면 운영자가 이 사실을 알 방법이 없으므로 헤더에 명시한다.
   */
  excludedFixtures: number;
};

/**
 * 서버가 참가자를 특정할 수 없는 골(운영 콘솔의 "익명 골로 기록" 또는 참가자 조회
 * 실패)에 채워 넣는 고정 플레이스홀더 문자열. `V1TournamentFixtureGoal` 타입에는
 * 이 상태를 나타내는 별도 플래그가 없어(익명 여부를 구분할 수단 자체가 없음) 서버가
 * 방출하는 이 리터럴로만 식별할 수 있다 (apps/v1_api/src/tournaments/
 * tournament-fixture-official-result.ts의 deriveTournamentFixtureOfficialGoals/
 * resolveTournamentFixtureOfficialResult). 진짜 근본 수정은 API
 * 계약에 `anonymous` 플래그를 실어 보내는 것이지만 그 변경은 이 파일의 소유 범위
 * 밖이라, 여기서는 알려진 플레이스홀더 값을 득점자 집계에서 제외해 "실재하지 않는
 * 득점자"가 TOP 10에 오르는 것만 막는다. 레거시 폴백 경로(playerId=null + 실제
 * 이름을 타이핑한 비회원/대타 득점자)는 이 리터럴과 다른 값이라 영향받지 않는다.
 */
const UNRESOLVED_GOAL_SCORER_PLACEHOLDER = '선수 정보 없음';

export function buildTournamentStatistics(
  fixtures: V1AdminBracketFixture[],
  scorerLimit = 10,
): TournamentStatistics {
  const scorers = new Map<string, TournamentScorerStat>();
  const teams = new Map<string, TournamentTeamStat>();
  let completedFixtures = 0;
  let excludedFixtures = 0;

  const ensureTeam = (registrationId: string | null, teamName: string) => {
    if (!registrationId) return null;
    const existing = teams.get(registrationId);
    if (existing) return existing;
    const created = {
      key: registrationId,
      teamName,
      played: 0,
      goalsFor: 0,
      goalsAgainst: 0,
    };
    teams.set(registrationId, created);
    return created;
  };

  for (const fixture of fixtures) {
    if (!fixture.result) continue;
    // 몰수·중단으로 끝난 경기는 정상 경기와 같은 무게로 집계하지 않는다 — 뛰지 않은
    // 경기의 몰수 0:0이 완주한 무실점 경기와 동률로 비교되면 안 되고, 중단된 경기의
    // 스코어도 정규시간을 다 채운 경기와 나란히 셀 수 없다.
    if (fixture.result.outcomeReason !== 'NORMAL') {
      excludedFixtures += 1;
      continue;
    }
    completedFixtures += 1;

    const home = ensureTeam(fixture.homeRegistrationId, fixture.homeTeamName);
    const away = ensureTeam(fixture.awayRegistrationId, fixture.awayTeamName);
    if (home) {
      home.played += 1;
      home.goalsFor += fixture.result.homeScore;
      home.goalsAgainst += fixture.result.awayScore;
    }
    if (away) {
      away.played += 1;
      away.goalsFor += fixture.result.awayScore;
      away.goalsAgainst += fixture.result.homeScore;
    }

    for (const goal of fixture.result.goals) {
      // 자책골은 경기 점수와 이벤트 타임라인에만 남고 개인 득점 순위에는 포함하지 않는다.
      if (goal.ownGoal) continue;
      // 참가자를 특정하지 못한 골(익명 골 등)은 실재하지 않는 "선수 정보 없음"
      // 득점자 행을 만들지 않도록 개인 득점 집계에서 제외한다.
      if (goal.playerName.trim() === UNRESOLVED_GOAL_SCORER_PLACEHOLDER) continue;
      const registrationId = goal.team === 'home'
        ? fixture.homeRegistrationId
        : fixture.awayRegistrationId;
      const teamName = goal.team === 'home'
        ? fixture.homeTeamName
        : fixture.awayTeamName;
      // `goal.playerId` is scoped to one game, so the same roster player gets a
      // different value in every fixture. `goal.playerUserId`(V1GameParticipant.userId)
      // is stable across the whole tournament, so prefer it when present — same
      // priority as the public individual-award ranking (public-tournament-records.
      // service.ts). Without it (non-member/substitute scorer, or legacy fallback
      // result), fall back to team+name — which still can't tell apart two players
      // with the same name on the same team, but that's the best signal available.
      const normalizedPlayerName = goal.playerName.trim().normalize('NFKC').toLocaleLowerCase('ko-KR');
      const normalizedTeamKey = registrationId
        ?? teamName.trim().normalize('NFKC').toLocaleLowerCase('ko-KR');
      const key = goal.playerUserId
        ? `user:${goal.playerUserId}`
        : `named:${normalizedTeamKey}:${normalizedPlayerName}`;
      const existing = scorers.get(key);
      if (existing) {
        existing.goals += 1;
      } else {
        scorers.set(key, {
          key,
          // 운영진에게는 득점자 실명이 함께 온다(`playerRealName`) — 다른 운영 화면과 같은 `실명 (닉네임)`.
          playerName: rosterPersonLabel({ displayName: goal.playerName, realName: goal.playerRealName }),
          teamName,
          goals: 1,
        });
      }
    }
  }

  const byName = (a: { teamName: string }, b: { teamName: string }) =>
    a.teamName.localeCompare(b.teamName, 'ko-KR');
  const teamRows = [...teams.values()];

  return {
    scorers: [...scorers.values()]
      .sort((a, b) => b.goals - a.goals || a.playerName.localeCompare(b.playerName, 'ko-KR') || byName(a, b))
      .slice(0, scorerLimit),
    leastConceded: [...teamRows]
      .sort((a, b) => a.goalsAgainst - b.goalsAgainst || b.played - a.played || b.goalsFor - a.goalsFor || byName(a, b)),
    mostScored: [...teamRows]
      .sort((a, b) => b.goalsFor - a.goalsFor || a.goalsAgainst - b.goalsAgainst || b.played - a.played || byName(a, b)),
    completedFixtures,
    excludedFixtures,
  };
}

/** Group phase is authoritative; ungrouped manual fixtures use the supported round labels. */
export function buildTournamentStageScorers(
  fixtures: V1AdminBracketFixture[],
  groups: Pick<V1AdminBracketGroup, 'id' | 'phase'>[],
  stage: 'final' | 'third_place',
): TournamentScorerStat[] {
  const phases = new Map(groups.map((group) => [group.id, group.phase]));
  const labels = stage === 'final' ? ['final', '결승'] : ['third_place', '3·4위전'];
  return buildTournamentStatistics(fixtures.filter((fixture) => fixture.groupId
    ? phases.get(fixture.groupId) === stage
    : labels.includes(fixture.round.trim())), Number.POSITIVE_INFINITY).scorers;
}

function TeamGoalkeepers({ registrationId }: { registrationId: string }) {
  const { data, isPending, isError, error, refetch } = useV1AdminTournamentPlayers(registrationId);
  if (isPending) return <span>등록 GK 조회 중…</span>;
  if (isError || !data) return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span>{extractErrorMessage(error, '등록 GK를 불러오지 못했어요.')}</span>
      <AdminButton variant="ghost" size="sm" onClick={() => void refetch()} className="text-[var(--blue700)]">
        GK 다시 시도
      </AdminButton>
    </span>
  );
  const goalkeepers = data.players.filter((player) => player.goalkeeper && !player.removedAt);
  return <span className="block">등록 GK: {goalkeepers.length > 0
    ? goalkeepers.map((player) => player.nickname
      ? rosterPersonLabel({ displayName: player.nickname, realName: player.realName })
      : player.realName).join(', ')
    : '등록된 GK가 없어요.'}</span>;
}

export function TournamentStatisticsTab({ tournamentId }: { tournamentId: string }) {
  const { data, isPending, isError, error, refetch } = useV1AdminBracket(tournamentId);

  if (isPending) return <div className="p-4"><AdminTableSkeleton rows={6} cols={4} /></div>;
  if (isError || !data) {
    return (
      <div className="p-4">
        <AdminEmpty
          title="통계를 불러오지 못했어요."
          description={extractErrorMessage(error, '') || undefined}
          action={<AdminButton variant="secondary" size="sm" onClick={() => void refetch()}>다시 시도</AdminButton>}
        />
      </div>
    );
  }

  const stats = buildTournamentStatistics(data.fixtures);
  const finalScorers = buildTournamentStageScorers(data.fixtures, data.groups, 'final');
  const thirdPlaceScorers = buildTournamentStageScorers(data.fixtures, data.groups, 'third_place');
  const minimumConceded = stats.leastConceded[0]?.goalsAgainst;
  const maxGoalsFor = stats.mostScored[0]?.goalsFor ?? 0;
  const maxGoalsAgainst = stats.leastConceded.reduce((max, row) => Math.max(max, row.goalsAgainst), 0);
  const maxScorerGoals = stats.scorers[0]?.goals ?? 0;
  const maxFinalGoals = finalScorers[0]?.goals ?? 0;
  const maxThirdGoals = thirdPlaceScorers[0]?.goals ?? 0;
  const totalGoals = stats.mostScored.reduce((sum, row) => sum + row.goalsFor, 0);
  const avgGoalsPerMatch = stats.completedFixtures > 0 ? (totalGoals / stats.completedFixtures).toFixed(1) : '0.0';
  const topAttackTeam = stats.mostScored[0];
  const topDefenseTeam = stats.leastConceded[0];

  const maxComparisonGoals = Math.max(
    1,
    ...stats.mostScored.slice(0, 6).map((row) => Math.max(row.goalsFor, row.goalsAgainst)),
  );

  return (
    <div className="tm-content-enter space-y-6">
      <div>
        <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">대회 통계</h2>
        <p className="mt-1 text-[length:var(--font-size-caption)] leading-relaxed text-[var(--text-muted)]">
          결과가 확정된 {stats.completedFixtures.toLocaleString('ko-KR')}경기를 기준으로 자동 집계해요.
          {stats.excludedFixtures > 0 && (
            <>
              {' '}
              몰수·중단으로 끝난 {stats.excludedFixtures.toLocaleString('ko-KR')}경기는 제외했어요.
            </>
          )}
        </p>
      </div>

      {/* Unified Option A Hairline KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--list-row-border)] border-y border-[var(--list-row-border)] bg-[var(--card-surface)]">
        <AdminKpiCard
          flat
          label="집계 완료 경기"
          value={`${stats.completedFixtures.toLocaleString('ko-KR')}경기`}
          sub={
            stats.excludedFixtures > 0
              ? `몰수·중단 ${stats.excludedFixtures.toLocaleString('ko-KR')}경기 제외`
              : '결과 확정 기준'
          }
          tone="neutral"
        />
        <AdminKpiCard
          flat
          label="총 득점"
          value={`${totalGoals.toLocaleString('ko-KR')}골`}
          sub={stats.completedFixtures > 0 ? `경기당 평균 ${avgGoalsPerMatch}골` : '아직 기록 없음'}
          tone="neutral"
        />
        <AdminKpiCard
          flat
          label="최다 득점 팀"
          value={topAttackTeam ? topAttackTeam.teamName : '—'}
          sub={topAttackTeam ? `${topAttackTeam.goalsFor}득점 · ${topAttackTeam.played}경기` : '집계 전'}
          tone="positive"
        />
        <AdminKpiCard
          flat
          label="최소 실점 팀"
          value={topDefenseTeam ? topDefenseTeam.teamName : '—'}
          sub={topDefenseTeam ? `${topDefenseTeam.goalsAgainst}실점 · ${topDefenseTeam.played}경기` : '집계 전'}
          tone="positive"
        />
      </div>

      {/* Team Attack vs Defense Comparative Horizontal Bar Chart */}
      {stats.mostScored.length > 0 && (
        <section
          aria-label="팀별 공격 · 수비 비교"
          className="border-b border-[var(--list-row-border)] pb-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">팀별 공격 · 수비 비교</h3>
              <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                팀별 득점과 실점을 같은 축으로 나란히 비교해요.
              </p>
            </div>
            <div className="flex items-center gap-4 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="h-2 w-2 rounded-xs bg-[var(--blue500)]" />
                득점
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="h-2 w-2 rounded-xs bg-[var(--grey400)]" />
                실점
              </span>
            </div>
          </div>
          <div className="space-y-3">
            {stats.mostScored.slice(0, 6).map((team) => {
              const gfPct = team.goalsFor > 0 ? Math.max(4, Math.round((team.goalsFor / maxComparisonGoals) * 100)) : 0;
              const gaPct = team.goalsAgainst > 0 ? Math.max(4, Math.round((team.goalsAgainst / maxComparisonGoals) * 100)) : 0;
              return (
                <div
                  key={team.key}
                  className="grid grid-cols-[minmax(112px,200px)_1fr_auto] items-center gap-3 sm:gap-4"
                >
                  <span className="truncate text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]" title={team.teamName}>
                    {team.teamName}
                  </span>
                  <div className="flex flex-col gap-1.5">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-soft)]">
                      <div
                        className="h-full rounded-full bg-[var(--blue500)] transition-all"
                        style={{ width: `${gfPct}%` }}
                      />
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-soft)]">
                      <div
                        className="h-full rounded-full bg-[var(--grey400)] transition-all"
                        style={{ width: `${gaPct}%` }}
                      />
                    </div>
                  </div>
                  <span className="whitespace-nowrap text-right text-[length:var(--font-size-caption)] tabular-nums text-[var(--text-muted)]">
                    <strong className="font-bold text-[var(--text-strong)]">{team.goalsFor}득</strong>
                    {' · '}
                    {team.goalsAgainst}실
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Team Attack vs Defense Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <AdminRankingCard
          title="최다 득점 팀"
          icon={<Trophy size={14} />}
          badge={stats.mostScored.length > 0 ? `${stats.mostScored.length}팀` : undefined}
          rows={stats.mostScored.map((row) => {
            const diff = row.goalsFor - row.goalsAgainst;
            return {
              key: row.key,
              name: row.teamName,
              sub: `${row.goalsAgainst}실점 · 득실 ${diff >= 0 ? `+${diff}` : diff}`,
              played: row.played,
              value: row.goalsFor,
              displayValue: `${row.goalsFor}골`,
              barPercent: maxGoalsFor > 0 ? Math.round((row.goalsFor / maxGoalsFor) * 100) : 0,
            };
          })}
          valueLabel="득점"
          barTone="blue"
        />
        <AdminRankingCard
          title="최소 실점 팀"
          description="실점이 적은 순, 같으면 경기 수가 많은 팀이 앞서요. 팀 기록이라 GK 개인 기록은 아니에요."
          icon={<ShieldCheck size={14} />}
          badge={stats.leastConceded.length > 0 ? `${stats.leastConceded.length}팀` : undefined}
          rows={stats.leastConceded.map((row) => ({
            key: row.key,
            name: row.teamName,
            sub: (
              <>
                {row.goalsFor}득점
                {row.goalsAgainst === minimumConceded && <TeamGoalkeepers registrationId={row.key} />}
              </>
            ),
            played: row.played,
            value: row.goalsAgainst,
            displayValue: `${row.goalsAgainst}골`,
            barPercent: maxGoalsAgainst > 0
              ? Math.round(((maxGoalsAgainst - row.goalsAgainst + 1) / (maxGoalsAgainst + 1)) * 100)
              : 100,
          }))}
          valueLabel="실점"
          barTone="green"
        />
      </div>

      {/* Individual Scorer Leaderboards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-6">
          <AdminRankingCard
            title="득점자 TOP 10"
            description="경기 결과에 이름이 기록된 득점만 합산해요."
            icon={<Award size={14} />}
            badge={stats.scorers.length > 0 ? `${stats.scorers.length}명` : undefined}
            rows={stats.scorers.map((row) => ({
              key: row.key,
              name: row.playerName,
              sub: row.teamName,
              value: row.goals,
              displayValue: `${row.goals}골`,
              barPercent: maxScorerGoals > 0 ? Math.round((row.goals / maxScorerGoals) * 100) : 0,
            }))}
            valueLabel="득점"
            showPlayed={false}
            barTone="amber"
            compactEmpty
            emptyTitle="개인 득점 기록이 아직 없어요."
            emptyDescription="경기 운영 콘솔에서 득점 선수를 지정하면 자동으로 집계돼요."
          />
        </div>
        <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4">
          <AdminRankingCard
            title="결승전 득점자"
            description="자책골·승부차기는 빼요."
            rows={finalScorers.map((row) => ({
              key: row.key,
              name: row.playerName,
              sub: row.teamName,
              value: row.goals,
              displayValue: `${row.goals}골`,
              barPercent: maxFinalGoals > 0 ? Math.round((row.goals / maxFinalGoals) * 100) : 0,
            }))}
            valueLabel="득점"
            showPlayed={false}
            barTone="amber"
            compactEmpty
            emptyTitle="결승전 득점 기록이 아직 없어요."
          />
          <AdminRankingCard
            title="3·4위전 득점자"
            description="자책골·승부차기는 빼요."
            rows={thirdPlaceScorers.map((row) => ({
              key: row.key,
              name: row.playerName,
              sub: row.teamName,
              value: row.goals,
              displayValue: `${row.goals}골`,
              barPercent: maxThirdGoals > 0 ? Math.round((row.goals / maxThirdGoals) * 100) : 0,
            }))}
            valueLabel="득점"
            showPlayed={false}
            barTone="amber"
            compactEmpty
            emptyTitle="3·4위전 득점 기록이 아직 없어요."
          />
        </div>
      </div>
    </div>
  );
}
