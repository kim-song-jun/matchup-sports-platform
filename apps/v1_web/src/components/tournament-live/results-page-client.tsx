'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { ScopedLink as Link } from '@/components/providers/navigation-scope';
import { AdminEmpty } from '@/components/admin/admin-empty';
import { AdminListSkeleton } from '@/components/admin/admin-skeleton';
import { OpsPageHeader } from '@/components/tournament-ops/ops-page-header';
import { canManageTournamentResults, useTournamentOpsRole } from '@/components/tournament-ops/role-context';
import { latestConfirmedOf, overdueFixtureIdsOf, partitionResultFixtures } from '@/components/tournament-ops/result-partition';
import { buildLeagueFixtureTitles, resolveFixtureLabel } from '@/components/tournament-result-review/fixture-label';
import { describeResultReviewError } from '@/components/tournament-result-review/result-review-copy';
import { ErrorState } from '@/components/v1-ui/primitives';
import { DESKTOP_LIST_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useTournamentEndedFixtures } from '@/hooks/use-tournament-result-review';
import { fixtureDetailHref } from '@/lib/fixture-detail-route';
import { resolveTournamentLiveBase } from '@/lib/tournament-live-routes';
import { ResultFixtureList, type ResultListItem } from './result-fixture-list';
import { ResultPanel } from './result-panel';
import { publicResultViewBlockedReason, tournamentDetailErrorCode, useOperationsTournamentDetail } from './result-public-view';

/** 끝난 경기의 결과를 확정하거나 고치는 한 화면. */
export function ResultsPageClient({ tournamentId }: { tournamentId: string }) {
  const pathname = usePathname();
  const liveBase = resolveTournamentLiveBase(pathname, tournamentId);
  const searchParams = useSearchParams();
  const deepLinkFixtureId = searchParams.get('fixtureId');
  const isDesktop = useMediaQuery(DESKTOP_LIST_MEDIA_QUERY);
  const canAct = canManageTournamentResults(useTournamentOpsRole());

  const tournament = useOperationsTournamentDetail(tournamentId);
  const ended = useTournamentEndedFixtures(tournamentId);

  const [pickedFixtureId, setPickedFixtureId] = useState<string | null>(deepLinkFixtureId);
  const [fromDeepLink, setFromDeepLink] = useState(deepLinkFixtureId !== null);
  const [phoneShowsPanel, setPhoneShowsPanel] = useState(deepLinkFixtureId !== null);
  const [officializedFixtureId, setOfficializedFixtureId] = useState<string | null>(null);
  const [autoFixtureId, setAutoFixtureId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);

  // 같은 화면에서 뒤로·앞으로 이동하면 쿼리만 바뀐다 — 새 딥링크를 따른다.
  useEffect(() => {
    setPickedFixtureId(deepLinkFixtureId);
    setFromDeepLink(deepLinkFixtureId !== null);
    setPhoneShowsPanel(deepLinkFixtureId !== null);
    setOfficializedFixtureId(null);
  }, [deepLinkFixtureId, tournamentId]);

  const teamNamesByFixtureId = useMemo(() => {
    const map = new Map<string, { home: string; away: string }>();
    for (const fixture of tournament.data?.fixtures ?? []) {
      map.set(fixture.id, { home: fixture.homeTeamName ?? '미정', away: fixture.awayTeamName ?? '미정' });
    }
    return map;
  }, [tournament.data?.fixtures]);
  const leagueTitles = useMemo(() => buildLeagueFixtureTitles(tournament.data?.leagueFixtures), [tournament.data?.leagueFixtures]);
  const titleFor = useCallback(
    (item: ResultListItem) => resolveFixtureLabel(item, teamNamesByFixtureId.get(item.fixtureId), leagueTitles).title,
    [teamNamesByFixtureId, leagueTitles],
  );

  const overdueFixtureIds = useMemo(() => overdueFixtureIdsOf(ended.data?.liveWarnings), [ended.data?.liveWarnings]);
  const { pending, confirmed, voided } = useMemo(
    () => partitionResultFixtures(ended.data?.items ?? [], overdueFixtureIds),
    [ended.data?.items, overdueFixtureIds],
  );
  const all = useMemo(() => [...pending, ...confirmed, ...voided], [pending, confirmed, voided]);
  // 아무것도 고르지 않았거나 고른 경기가 목록에 없으면(딥링크 경기가 아직 안 끝났거나 이미 처리됨) 첫 확정 대기를,
  // 대기가 없으면 가장 늦게 치른 확정 경기를 자동으로 연다 — 대기를 다 처리한 뒤에도 오른쪽 칸이 비지 않게.
  // 자동으로 연 경기는 목록에 있는 동안 고정한다 — 15초 갱신에 앞 번호 경기가 끝나도 쓰던 패널이 바뀌면 안 된다.
  const autoAnchorId = all.some((item) => item.fixtureId === autoFixtureId)
    ? autoFixtureId
    : ((pending[0] ?? latestConfirmedOf(confirmed))?.fixtureId ?? null);
  useEffect(() => {
    if (autoAnchorId !== autoFixtureId) setAutoFixtureId(autoAnchorId);
  }, [autoAnchorId, autoFixtureId]);
  const selected =
    all.find((item) => item.fixtureId === pickedFixtureId) ?? all.find((item) => item.fixtureId === autoAnchorId) ?? null;
  const pickMissing = ended.isSuccess && pickedFixtureId !== null && !all.some((item) => item.fixtureId === pickedFixtureId);
  const keyword = searchQuery.trim().toLowerCase();
  const matchesFilter = useCallback(
    (item: ResultListItem) => {
      if (!keyword) return true;
      return `${titleFor(item)} ${item.fieldName ?? ''}`.toLowerCase().includes(keyword);
    },
    [keyword, titleFor],
  );
  const filteredPending = useMemo(() => pending.filter(matchesFilter), [pending, matchesFilter]);
  const filteredConfirmed = useMemo(() => confirmed.filter(matchesFilter), [confirmed, matchesFilter]);
  const filteredVoided = useMemo(() => voided.filter(matchesFilter), [voided, matchesFilter]);

  // 참가자에게 보이는 결과가 있는 경기(확정됨·결과 무효)만. 종류가 오기 전에는 만들지 않는다 —
  // 정규 리그가 대회 라우트로 링크돼 404 가 된다.
  const hasPublicResult = selected !== null && !pending.some((item) => item.fixtureId === selected.fixtureId);
  const tournamentKind = tournament.data?.kind;
  const publicViewBlockedReason = publicResultViewBlockedReason(tournament.data, tournamentDetailErrorCode(tournament));
  const publicHref =
    hasPublicResult && publicViewBlockedReason === null && tournamentKind !== undefined
      ? fixtureDetailHref({
          isRegularLeague: tournamentKind === 'regular_league',
          competitionId: tournamentId,
          fixtureId: selected.fixtureId,
        })
      : null;

  const select = (item: ResultListItem) => {
    setPickedFixtureId(item.fixtureId);
    setFromDeepLink(false);
    setPhoneShowsPanel(true);
    setOfficializedFixtureId(null);
    setTimeout(() => panelHeadingRef.current?.focus(), 0);
  };

  const showList = isDesktop || !phoneShowsPanel || pickMissing || selected === null;
  const showPanel = selected !== null && (isDesktop || (phoneShowsPanel && !pickMissing));

  const nextPending =
    officializedFixtureId !== null && selected !== null && officializedFixtureId === selected.fixtureId
      ? pending.find((item) => item.fixtureId !== selected.fixtureId) ?? null
      : null;

  return (
    <div className="tm-content-enter flex flex-col gap-4">
      <OpsPageHeader
        tournamentTitle={tournament.data?.title}
        title="결과"
        action={ended.isSuccess ? <p className="shrink-0 pt-1 text-[length:var(--font-size-label)] text-[var(--text-body)]">끝난 경기 {all.length}</p> : undefined}
      />

      {canAct ? null : (
        <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">
          보기만 할 수 있어요. 결과 확정·고치기는 대회 운영자·플랫폼 운영자만 할 수 있어요.
        </p>
      )}

      {officializedFixtureId !== null && officializedFixtureId === selected?.fixtureId ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-soft)] px-3 py-2 text-[length:var(--font-size-label)] text-[var(--text-body)]">
          <span>공식 결과로 확정했어요.</span>
          {nextPending !== null ? (
            <button
              type="button"
              onClick={() => select(nextPending)}
              className="tm-btn tm-btn-sm tm-btn-primary shrink-0"
            >
              다음 대기 경기 · {titleFor(nextPending)}
            </button>
          ) : null}
        </div>
      ) : pickMissing ? (
        <p role="status" className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">
          전달받은 경기는 지금 목록에 없어요. 아직 끝나지 않았거나 이미 처리됐을 수 있어요.
        </p>
      ) : null}

      {ended.isPending ? (
        <AdminListSkeleton rows={5} />
      ) : ended.isError ? (
        <ErrorState message={describeResultReviewError(ended.error)} onRetry={() => void ended.refetch()} />
      ) : all.length === 0 ? (
        <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]">
          <AdminEmpty
            title="아직 끝난 경기가 없어요"
            action={
              <Link href={`${liveBase}/operations`} className="inline-flex min-h-11 items-center font-semibold text-[var(--blue700)] underline underline-offset-2">
                운영 보드로 가기
              </Link>
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)] lg:items-start">
          {showList ? (
            <div className="flex flex-col gap-3">
              {all.length >= 6 ? (
                <input
                  type="search"
                  aria-label="경기 검색"
                  placeholder="팀명·구장 검색"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-[40px] w-full rounded-[var(--radius-input)] border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-body-sm)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--blue500)] focus:outline-none"
                />
              ) : null}
              <ResultFixtureList
                pending={filteredPending}
                confirmed={filteredConfirmed}
                voided={filteredVoided}
                selectedFixtureId={selected?.fixtureId ?? null}
                onSelect={select}
                titleFor={titleFor}
                boardHref={`${liveBase}/operations`}
                overdueFixtureIds={overdueFixtureIds}
              />
            </div>
          ) : null}
          {isDesktop && selected === null ? (
            <p className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-6 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
              왼쪽에서 경기를 고르면 기록과 결과가 보여요.
            </p>
          ) : null}
          {showPanel ? (
            <div className="flex min-w-0 flex-col gap-3">
              {!isDesktop ? (
                <button
                  type="button"
                  onClick={() => setPhoneShowsPanel(false)}
                  className="inline-flex min-h-11 items-center gap-1 self-start rounded-lg text-[length:var(--font-size-label)] font-semibold text-[var(--blue700)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  목록으로
                </button>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <h2 ref={panelHeadingRef} tabIndex={-1} className="min-w-0 text-[length:var(--font-size-body-lg)] font-semibold text-[var(--text-strong)] outline-none">
                  {titleFor(selected)}
                </h2>
                {publicHref !== null ? (
                  <Link
                    href={publicHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 shrink-0 items-center font-semibold text-[length:var(--font-size-label)] text-[var(--blue700)] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                  >
                    공개 화면에서 보기
                  </Link>
                ) : null}
              </div>
              {hasPublicResult && publicViewBlockedReason !== null ? (
                <p className="text-[length:var(--font-size-label)] text-[var(--text-body)]">{publicViewBlockedReason}</p>
              ) : null}
              <ResultPanel
                key={selected.gameId}
                gameId={selected.gameId}
                tournamentId={tournamentId}
                isRegularLeague={tournament.data?.kind === 'regular_league'}
                autoOpenFix={canAct && fromDeepLink && selected.fixtureId === deepLinkFixtureId}
                onSaved={() => void ended.refetch()}
                onOfficialized={() => {
                  setPickedFixtureId(selected.fixtureId);
                  setOfficializedFixtureId(selected.fixtureId);
                }}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
