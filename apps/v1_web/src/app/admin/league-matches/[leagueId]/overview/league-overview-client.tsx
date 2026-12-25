'use client';

import Link from 'next/link';
import { CheckCircle2, ChevronRight, Circle } from 'lucide-react';
import { AdminKpiCard, AdminKpiGridSkeleton, AdminLinkButton } from '@/components/admin';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useLeagueSettings } from '@/hooks/use-league-settings';
import { useV1AdminLeagueMatch, useV1AdminLeagueTeams } from '@/hooks/admin/use-v1-admin-leagues';
import { formatDate, formatDateRange } from '@/app/admin/tournaments/[id]/tournament-admin-shared';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { leagueFixtureMatchupLabel } from '@/lib/league-fixture-meta';
import { pickLeagueNextAction } from '@/lib/league-next-action';
import { leagueLifecycleLabel } from '@/lib/v1-status-labels';
import { LeagueNextActionCard } from '../league-next-action-card';

interface SetupCheckItem {
  label: string;
  done: boolean;
  detail: string;
  href: string;
}

/**
 * 리그 상세 개요 — 대회 어드민 `TournamentOverviewSection` 과 같은 정보 구조.
 * 진행 중인 할 일 · 기간/모집 요약 · KPI 카드 · 설정 체크리스트를 한 화면에 모은다.
 */
export function LeagueOverviewClient({ leagueId }: { leagueId: string }) {
  const league = useV1AdminLeagueMatch(leagueId);
  const settings = useLeagueSettings(leagueId);
  const teams = useV1AdminLeagueTeams(leagueId);

  if (league.isPending || settings.isPending) {
    return <AdminKpiGridSkeleton count={3} />;
  }

  if (league.isError || !league.data || settings.isError || !settings.data) {
    return (
      <ErrorState
        message={extractOperatorErrorMessage(league.error ?? settings.error, '리그 정보를 불러오지 못했어요.')}
        onRetry={() => {
          if (league.isError || !league.data) void league.refetch();
          if (settings.isError || !settings.data) void settings.refetch();
        }}
      />
    );
  }

  const data = league.data;
  const basePath = `/admin/league-matches/${encodeURIComponent(leagueId)}`;
  const teamNameById = new Map((teams.data?.teams ?? []).map((team) => [team.teamId, team.name]));
  const nextAction = pickLeagueNextAction(data.fixtures);
  const officialCount = data.fixtures.filter((fixture) => fixture.resultStage === 'official').length;
  const endsOn = settings.data?.endsOn ?? null;
  const minPlayers = settings.data?.minPlayers ?? data.minPlayers ?? 1;
  const maxPlayers = settings.data?.maxPlayers !== undefined ? settings.data.maxPlayers : data.maxPlayers;

  const rosterSummary = maxPlayers === null || maxPlayers === undefined ? '제한 없음' : `${minPlayers}~${maxPlayers}명`;
  const capacitySummary = data.maxTeams === null ? '무제한' : `정원 ${data.maxTeams}팀`;

  const setupItems: SetupCheckItem[] = [
    {
      label: '참가비 · 입금 계좌',
      done: data.entryFeeConfiguredAt !== null,
      detail: data.entryFeeConfiguredAt !== null
        ? data.entryFee === 0
          ? '무료 리그로 확정됨'
          : `${data.entryFee.toLocaleString('ko-KR')}원`
        : '아직 정하지 않았어요',
      href: `${basePath}/registrations`,
    },
    {
      label: '참가팀 구성',
      done: data.teamIds.length >= 2,
      detail: `${data.teamIds.length}팀 등록`,
      href: `${basePath}/schedule`,
    },
    {
      label: '대진 일정',
      done: data.fixtures.length > 0,
      detail: data.fixtures.length > 0 ? `${data.fixtures.length}경기 생성됨` : '일정에서 대진을 만들어 주세요',
      href: `${basePath}/schedule`,
    },
    {
      label: '기본 정보 · 모집 조건',
      done: Boolean(settings.data?.regionId && data.startsOn),
      detail: `${capacitySummary} · 명단 ${rosterSummary}`,
      href: `${basePath}/edit`,
    },
    {
      label: '경기 · 징계 규정',
      done: data.yellowAccumulationLimit != null || data.redCardSuspensionMatches != null || data.teamFoulThreshold != null,
      detail: '경기 시간 · 파울 · 경고 누적 설정',
      href: `${basePath}/rules`,
    },
  ];

  return (
    <div className="tm-content-enter flex flex-col gap-6 break-keep">
      {nextAction ? (
        <LeagueNextActionCard
          action={nextAction}
          leagueId={leagueId}
          matchupLabel={leagueFixtureMatchupLabel(nextAction.fixture, teamNameById)}
        />
      ) : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <div className="grid grid-cols-1 divide-y divide-[var(--list-row-border)] overflow-hidden rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <AdminKpiCard
              flat
              label="참가 팀"
              value={data.teamIds.length}
              sub={data.maxTeams === null ? '정원 무제한' : `정원 ${data.maxTeams}팀`}
              href={`${basePath}/schedule`}
              ariaLabel={`참가 팀 ${data.teamIds.length}팀, 일정으로 이동`}
            />
            <AdminKpiCard
              flat
              label="경기"
              value={data.fixtures.length}
              sub={data.fixtures.length === 0 ? '아직 없어요' : `확정 ${officialCount}경기`}
              href={`${basePath}/schedule`}
              ariaLabel={`경기 ${data.fixtures.length}개, 일정으로 이동`}
            />
            <AdminKpiCard
              flat
              label="접수 상태"
              value={data.registrationOpen ? '접수 중' : leagueLifecycleLabel(data.lifecycleStatus ?? '')}
              sub={`직접 신청 ${data.activeRegistrationCount}팀`}
              href={`${basePath}/registrations`}
              ariaLabel={`접수 상태, 신청 관리로 이동`}
            />
          </div>

          <section aria-label="준비 항목" className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
            <h2 className="mb-2 text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">준비 항목</h2>
            <ul className="divide-y divide-[var(--list-row-border)]" role="list">
              {setupItems.map((item) => (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    className="group flex min-h-[52px] items-center justify-between gap-3 py-2.5 transition-colors hover:bg-[var(--surface-soft)]/60 rounded-xl px-2 -mx-2 focus-visible:outline-2 focus-visible:outline-[var(--blue500)] focus-visible:outline-offset-2"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      {item.done ? (
                        <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[var(--green700)]" aria-hidden="true" />
                      ) : (
                        <Circle size={18} className="mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <p className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">{item.label}</p>
                        <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{item.detail}</p>
                      </div>
                    </div>
                    <ChevronRight
                      size={16}
                      aria-hidden="true"
                      className="shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--blue600)]"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <section
          aria-label="리그 운영 요약"
          className="flex flex-col gap-3 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5"
        >
          <p className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
            {data.lifecycleStatus ? leagueLifecycleLabel(data.lifecycleStatus) : '리그 현황'}
            {data.seriesId ? ' · 리그 체계 소속' : ' · 독립 리그'}
          </p>
          <dl className="grid grid-cols-1 items-start gap-x-4 gap-y-2.5 sm:grid-cols-3 xl:grid-cols-1">
            <div>
              <dt className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">리그 기간</dt>
              <dd className="text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)]">
                {data.startsOn ? formatDateRange(data.startsOn, endsOn) : '미정'}
              </dd>
            </div>
            <div>
              <dt className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">신청 마감</dt>
              <dd className="text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)]">
                {data.registrationDeadlineAt ? formatDate(data.registrationDeadlineAt) : '마감 없음'}
              </dd>
            </div>
            <div>
              <dt className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">모집 정원 · 명단</dt>
              <dd className="text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)]">
                {`${capacitySummary} · ${rosterSummary}`}
              </dd>
            </div>
          </dl>
          {data.seriesId ? (
            <AdminLinkButton
              href={`/admin/league-series/${encodeURIComponent(data.seriesId)}`}
              variant={data.state === 'completed' ? 'primary' : 'accent'}
              size="md"
              className="mt-1 w-full justify-center"
            >
              리그 체계 · 승강 관리
            </AdminLinkButton>
          ) : null}
        </section>
      </div>
    </div>
  );
}
