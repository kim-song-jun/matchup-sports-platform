'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useId, useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import { ScopedLink as Link } from '@/components/providers/navigation-scope';
import { AdminEmpty } from '@/components/admin/admin-empty';
import { AdminButton, AdminLinkButton } from '@/components/admin/admin-button';
import { AdminPageActions } from '@/components/admin/admin-page-actions';
import { AdminListSkeleton } from '@/components/admin/admin-skeleton';
import { AdminToasts, useAdminToast } from '@/components/admin/admin-toast';
import { buildLeagueFixtureTitles } from '@/components/tournament-result-review/fixture-label';
import { OpsPageHeader } from '@/components/tournament-ops/ops-page-header';
import { canAssignOperations, useTournamentOpsRole } from '@/components/tournament-ops/role-context';
import { ErrorState } from '@/components/v1-ui/primitives';
import { ScoreboardEntryButton, ScoreboardEntrySheet } from '@/components/scoreboard/scoreboard-entry';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import {
  useV1TournamentFields,
  useV1TournamentStaffAssignments,
} from '@/hooks/use-v1-api';
import { useV1UpdateLeagueFixture } from '@/hooks/admin/use-v1-admin-leagues';
import { useV1UpdateFixture } from '@/hooks/admin/use-v1-admin-tournaments';
import { kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { useStagePlanView } from '@/hooks/use-stage-plan';
import { StageTieNotice, stageTieDecideHref } from '@/components/admin/stages/stage-tie-notice';
import { OPERATIONS_BOARD_POLL_INTERVAL_MS } from '@/lib/operations-board-polling';
import { pendingStageTieDecisions } from '@/lib/stage-ties';
import { DESKTOP_LIST_MEDIA_QUERY, MD_UP_MEDIA_QUERY, WIDE_TABLE_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { resolveTournamentLiveBase } from '@/lib/tournament-live-routes';
import { competitionFixtureName } from '@/lib/tournament-round-label';
import type { V1TournamentOperationsBoardItem } from '@/types/api';
import { BoardCardView } from './board-card';
import { FieldChips } from './field-chips';
import { MatchInfoSheet } from './match-info-sheet';
import { buildOperationsBoardItems, type ParticipantView } from './operations-board-actions';
import { OperationsBoardPhoneHeader } from './operations-board-phone-header';
import { OperationsListView } from './operations-list-view';
import { OperationsPhoneList } from './operations-phone-list';
import { OperationsTimeline } from './operations-timeline';
import { OpsCalendarSlotSheet, type CalendarSlotTarget } from './ops-calendar-slot-sheet';
import { OpsFixtureTimeSheet } from './ops-fixture-time-sheet';
import {
  NO_FIELD_KEY,
  buildBoardCards,
  buildFieldColumns,
  formatDayLabel,
  kstDayKey,
  kstTimeLabel,
  listMatchDays,
  pickBoardDay,
  usesFieldStaff,
  type BoardCard,
} from './ops-board-model';
import { participantLinkOf, useOperationsTournamentDetail } from './result-public-view';
import { useOperationsBoardAll } from './use-operations-board-all';

const TEAM_TBD = '팀 미정';
const MAX_FIELD_COLUMNS = 3;

type BoardStatusFilter = '' | 'scheduled' | 'live' | 'result-pending' | 'done';

const BOARD_STATUS_OPTIONS: Array<{ value: BoardStatusFilter; label: string }> = [
  { value: '', label: '전체' },
  { value: 'scheduled', label: '예정' },
  { value: 'live', label: '진행 중' },
  { value: 'result-pending', label: '결과 대기' },
  { value: 'done', label: '완료' },
];

function matchesBoardStatusFilter(card: BoardCard, filter: BoardStatusFilter): boolean {
  if (filter === '') return true;
  if (filter === 'done') return card.state === 'result-done' || card.state === 'result-void';
  return card.state === filter;
}

function shiftDayKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = next.getUTCFullYear();
  const mm = String(next.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(next.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** 팀이 정해진 쪽은 팀 이름, 아니면 자리 이름(「A조 1위」)이다. */
function sideName(registrationId: string | null | undefined, teamName: string | null | undefined, slotLabel: string | null | undefined): string {
  if (!registrationId) return slotLabel || TEAM_TBD;
  return teamName && teamName !== 'TBD' ? teamName : TEAM_TBD;
}

const CONTROL_BUTTON =
  'inline-flex min-h-[36px] md:min-h-[32px] md:h-[32px] items-center gap-1.5 rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

interface Props {
  tournamentId: string;
}

export function OperationsBoardClient({ tournamentId }: Props) {
  const pathname = usePathname();
  // 두 표면(어드민·스태프)에서 같이 쓰므로 링크는 지금 표면을 따라간다. 스태프 표면의 콘솔은 돌아올 곳을 쿼리로 안다.
  const liveBase = resolveTournamentLiveBase(pathname, tournamentId);
  const consoleQuery = liveBase.startsWith('/admin/') ? '' : '?from=board';
  const role = useTournamentOpsRole();
  const isDesktop = useMediaQuery(DESKTOP_LIST_MEDIA_QUERY);
  const isMdUp = useMediaQuery(MD_UP_MEDIA_QUERY);
  const isWideTable = useMediaQuery(WIDE_TABLE_MEDIA_QUERY);
  const bundleHeadingId = useId();

  const board = useOperationsBoardAll(tournamentId);
  const tournament = useOperationsTournamentDetail(tournamentId);
  const fields = useV1TournamentFields(tournamentId, { refetchInterval: false });
  const staff = useV1TournamentStaffAssignments(tournamentId);
  // Only the roles that can decide a tie read the stage plan; the board does not know whether this competition is staged.
  const canDecideTies = canAssignOperations(role);
  const stageView = useStagePlanView(tournamentId, { enabled: canDecideTies, refetchInterval: OPERATIONS_BOARD_POLL_INTERVAL_MS, whenStaged: true });
  const ties = useMemo(() => (stageView.data ? pendingStageTieDecisions(stageView.data) : []), [stageView.data]);
  const managementBase = role === 'PLATFORM_OPS'
    ? `/admin/tournaments/${encodeURIComponent(tournamentId)}`
    : `/tournament-management/tournaments/${encodeURIComponent(tournamentId)}`;

  const [mountNow] = useState(() => new Date());
  const now = useMemo(
    () => (board.dataUpdatedAt > 0 ? new Date(board.dataUpdatedAt) : mountNow),
    [board.dataUpdatedAt, mountNow],
  );

  const [view, setView] = useState<'timeline' | 'list'>('timeline');
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [fieldPick, setFieldPick] = useState<string[] | null>(null);
  const [statusFilter, setStatusFilter] = useState<BoardStatusFilter>('');
  const [onlyChecks, setOnlyChecks] = useState(false);
  const [infoFixtureId, setInfoFixtureId] = useState<string | null>(null);
  const [timeFixtureId, setTimeFixtureId] = useState<string | null>(null);
  const [slotTarget, setSlotTarget] = useState<CalendarSlotTarget | null>(null);
  const [scoreboardOpen, setScoreboardOpen] = useState(false);
  const { toasts, showToast, dismiss } = useAdminToast();
  const { confirm, ConfirmModal } = useConfirm();
  const updateTournamentFixture = useV1UpdateFixture(tournamentId);
  const updateLeagueFixture = useV1UpdateLeagueFixture(tournamentId);

  const fixturesById = useMemo(() => new Map((tournament.data?.fixtures ?? []).map((f) => [f.id, f] as const)), [tournament.data?.fixtures]);
  const leagueTitles = useMemo(() => buildLeagueFixtureTitles(tournament.data?.leagueFixtures), [tournament.data?.leagueFixtures]);

  const labelFor = useCallback(
    (item: V1TournamentOperationsBoardItem) => {
      const fixture = fixturesById.get(item.fixtureId);
      let title: string;
      if (fixture || (item.homeTeamName && item.awayTeamName)) {
        const home = sideName(item.homeRegistrationId, fixture?.homeTeamName ?? item.homeTeamName, fixture?.homeSlotLabel);
        const away = sideName(item.awayRegistrationId, fixture?.awayTeamName ?? item.awayTeamName, fixture?.awaySlotLabel);
        title = `${home} vs ${away}`;
      } else {
        title = leagueTitles.get(item.fixtureId) ?? (typeof item.fixtureNumber === 'number' ? `${item.fixtureNumber}번 경기` : '경기');
      }
      const subtitle = item.round
        ? competitionFixtureName({ displayTitle: item.displayTitle, groupName: item.groupName, round: item.round, legNumber: item.legNumber })
        : '';
      return { title, subtitle };
    },
    [fixturesById, leagueTitles],
  );

  const staffItems = useMemo(() => staff.data?.items ?? [], [staff.data?.items]);
  const registeredFields = useMemo(() => fields.data?.items ?? [], [fields.data?.items]);

  const cards = useMemo(() => {
    const liveWarnings = new Map((board.data?.liveWarnings ?? []).map((entry) => [entry.fixtureId, entry.warnings] as const));
    return buildBoardCards({ items: board.data?.items ?? [], liveWarnings, labelFor, staff: staffItems, role, now });
  }, [board.data, labelFor, staffItems, role, now]);

  const todayKey = kstDayKey(now.toISOString());
  const nowLabel = kstTimeLabel(now.toISOString());
  // 「기준」은 보드 데이터를 마지막으로 받은 시각이다. 기기 시계를 쓰면 갱신이 멈춰도 계속 최신처럼 보인다.
  const updatedLabel = board.dataUpdatedAt > 0 ? kstTimeLabel(new Date(board.dataUpdatedAt).toISOString()) : nowLabel;
  const refreshStalled = board.data !== undefined && (board.isError || board.fetchStatus === 'paused');
  const days = useMemo(() => listMatchDays(cards), [cards]);
  const defaultDay = pickBoardDay(days, todayKey) ?? todayKey;
  const activeDay = pickedDay ?? defaultDay;

  const isRegularLeague = tournament.data?.kind === 'regular_league';
  const canEditFixtureTime = canAssignOperations(role) && !isRegularLeague;
  const canQuickEditCalendar =
    activeDay !== null && (isRegularLeague ? role === 'PLATFORM_OPS' : canAssignOperations(role));
  const columnsAll = useMemo(
    () => buildFieldColumns(cards, activeDay, registeredFields, staffItems, { includeRegisteredFields: canQuickEditCalendar }),
    [cards, activeDay, registeredFields, staffItems, canQuickEditCalendar],
  );
  // 구장 수는 실제 구장만 센다. 구장 미정 열은 골라서 거르는 대상이 아니라 늘 보이고 늘 센다.
  const fieldColumns = columnsAll.filter((column) => column.key !== NO_FIELD_KEY);
  const noFieldColumn = columnsAll.find((column) => column.key === NO_FIELD_KEY);
  const multiPick = isDesktop && fieldColumns.length > MAX_FIELD_COLUMNS;
  const chipColumns = multiPick ? fieldColumns : columnsAll;
  const validPick = (fieldPick ?? []).filter((key) => chipColumns.some((column) => column.key === key));
  const selectedKeys = multiPick
    ? validPick.length > 0
      ? validPick
      : fieldColumns.slice(0, MAX_FIELD_COLUMNS).map((column) => column.key)
    : validPick.slice(0, 1);
  const visibleColumnsRaw = multiPick
    ? [...fieldColumns.filter((column) => selectedKeys.includes(column.key)), ...(noFieldColumn ? [noFieldColumn] : [])]
    : selectedKeys.length === 0
      ? columnsAll
      : columnsAll.filter((column) => selectedKeys.includes(column.key));
  const visibleColumns =
    visibleColumnsRaw.length > 0
      ? visibleColumnsRaw
      : [{ key: NO_FIELD_KEY, name: '구장 미정', staffLine: '구장을 정해 주세요', expiresLabel: null, count: 0 }];
  const passesFieldFilter = (card: BoardCard) =>
    selectedKeys.length === 0 || selectedKeys.includes(card.fieldKey) || (multiPick && card.fieldKey === NO_FIELD_KEY);

  const scopeCards = cards.filter((card) => (card.dayKey === activeDay || card.dayKey === null) && passesFieldFilter(card));
  const allDayScopeCards = cards.filter((card) => card.dayKey === activeDay || card.dayKey === null);
  const checkCount = scopeCards.filter((card) => card.checks.length > 0).length;
  const totalCheckCount = allDayScopeCards.filter((card) => card.checks.length > 0).length;
  const hiddenCheckCount = Math.max(0, totalCheckCount - checkCount);
  const warningFieldKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const card of cards) {
      if (card.dayKey === activeDay && card.checks.length > 0) {
        keys.add(card.fieldKey);
      }
    }
    return keys;
  }, [cards, activeDay]);
  const shown = scopeCards.filter(
    (card) => (!onlyChecks || card.checks.length > 0) && matchesBoardStatusFilter(card, statusFilter),
  );
  const dayShown = shown.filter((card) => card.dayKey !== null);
  const unscheduledShown = shown.filter((card) => card.dayKey === null);

  const dayCards = cards.filter((card) => card.dayKey === activeDay);
  const noDayGames = dayCards.length === 0;
  const endedCount = dayCards.filter((card) => card.state === 'result-pending' || card.state === 'result-done' || card.state === 'result-void').length;
  const liveCount = dayCards.filter((card) => card.state === 'live').length;
  const remainingCount = dayCards.filter((card) => card.state === 'scheduled').length;

  const infoCard = infoFixtureId === null ? null : (cards.find((card) => card.fixtureId === infoFixtureId) ?? null);
  const openInfo = useCallback((card: BoardCard) => setInfoFixtureId(card.fixtureId), []);
  // 시간·구장 저장(`PATCH /admin/fixtures/:id`)은 구장 배정과 같은 두 역할만 통과한다. 정규 리그 경기는 리그 일정 화면에서 바꾼다.
  const timeCard = timeFixtureId === null ? null : (cards.find((card) => card.fixtureId === timeFixtureId) ?? null);
  const openFixtureTime = useCallback((card: BoardCard) => setTimeFixtureId(card.fixtureId), []);
  const onEditFixtureTime = canEditFixtureTime ? openFixtureTime : undefined;
  const rescheduleBusy = updateTournamentFixture.isPending || updateLeagueFixture.isPending;

  const handleQuickReschedule = useCallback(
    async (fixtureId: string, target: { fieldKey: string; timeLabel: string }) => {
      if (!activeDay || rescheduleBusy) return;
      const targetCard = cards.find((c) => c.fixtureId === fixtureId);
      if (
        !targetCard ||
        targetCard.state === 'cancelled' ||
        targetCard.state === 'result-done' ||
        targetCard.state === 'result-void'
      ) {
        return;
      }
      const scheduledAt = kstDatetimeLocalToIso(`${activeDay}T${target.timeLabel}`);
      if (!scheduledAt) return;
      if (targetCard.state === 'live' || targetCard.state === 'result-pending') {
        const ok = await confirm({
          title: '경기 일정을 바꿀까요?',
          message: '진행 중이거나 결과 확인 중인 경기예요. 시간/구장을 바꿀까요?',
          confirmLabel: '시간·구장 바꾸기',
        });
        if (!ok) return;
      }
      const nextFieldId = target.fieldKey === NO_FIELD_KEY ? null : target.fieldKey;
      const targetAtMs = Date.parse(scheduledAt);
      const clash =
        nextFieldId === null
          ? null
          : (cards.find(
              (other) =>
                other.fixtureId !== fixtureId &&
                other.state !== 'cancelled' &&
                other.item.fieldId === nextFieldId &&
                other.item.scheduledAt !== null &&
                Date.parse(other.item.scheduledAt) === targetAtMs,
            ) ?? null);
      if (clash !== null) {
        const ok = await confirm({
          title: '시간·구장이 겹쳐요',
          message: `${clash.title} 경기와 같은 시간·구장에 배정해요. 그대로 옮길까요?`,
          confirmLabel: '그대로 이동',
        });
        if (!ok) return;
      }
      const fieldName =
        target.fieldKey === NO_FIELD_KEY
          ? '구장 미정'
          : (columnsAll.find((col) => col.key === target.fieldKey)?.name ?? '선택 구장');
      try {
        if (isRegularLeague) {
          await updateLeagueFixture.mutateAsync({
            teamMatchId: fixtureId,
            body: { startsAt: scheduledAt, fieldId: nextFieldId },
          });
        } else {
          await updateTournamentFixture.mutateAsync({
            fixtureId,
            scheduledAt,
            fieldId: nextFieldId,
          });
        }
        setSlotTarget(null);
        showToast(`${targetCard.title} · ${target.timeLabel} (${fieldName})으로 옮겼어요.`, 'success');
      } catch (err) {
        showToast(extractOperatorErrorMessage(err, '경기 시간·구장을 옮기지 못했어요.'), 'error');
      }
    },
    [activeDay, cards, columnsAll, confirm, isRegularLeague, rescheduleBusy, showToast, updateLeagueFixture, updateTournamentFixture],
  );
  const renderCard = useCallback(
    (card: BoardCard, showField = false, variant: 'calendar' | 'list' | 'dock' = 'list') => (
      <BoardCardView
        key={card.fixtureId}
        card={card}
        liveBase={liveBase}
        consoleQuery={consoleQuery}
        showField={showField}
        variant={variant}
        onOpenInfo={openInfo}
        onEditFixtureTime={onEditFixtureTime}
      />
    ),
    [liveBase, consoleQuery, openInfo, onEditFixtureTime],
  );
  const renderCalendarCard = useCallback(
    (card: BoardCard) => renderCard(card, false, 'calendar'),
    [renderCard],
  );

  const isRefreshing = board.isFetching || fields.isFetching || staff.isFetching;
  const refresh = () => {
    void board.refetch();
    void fields.refetch();
    void staff.refetch();
    void tournament.refetch();
    if (canDecideTies && stageView.isSuccess) void stageView.refetch();
  };

  const loading = board.isPending || tournament.isPending || fields.isPending || staff.isPending;
  const participantLink = participantLinkOf(tournament);
  const publicView: ParticipantView | null =
    participantLink.state === 'pending'
      ? null
      : participantLink.state === 'blocked'
        ? { blockedReason: participantLink.reason }
        : { href: participantLink.isLeague ? `/league-matches/${tournamentId}` : `/tournaments/${tournamentId}` };
  const showStaffHint = staff.isSuccess && !usesFieldStaff(staffItems) && canAssignOperations(role) && cards.length > 0;
  const phoneColumn = !isDesktop && selectedKeys.length === 1 ? columnsAll.find((column) => column.key === selectedKeys[0]) : undefined;
  const scoreboardDefaultField =
    selectedKeys.length === 1 ? (columnsAll.find((column) => column.key === selectedKeys[0])?.name ?? null) : null;
  const hasMultiMatchDays = days.length > 1;
  const prevMatchDay = activeDay ? (days.filter((d) => d < activeDay).at(-1) ?? null) : null;
  const nextMatchDay = activeDay ? (days.find((d) => d > activeDay) ?? null) : null;
  const nowTimeLabel = activeDay !== null && activeDay === todayKey ? nowLabel : null;
  const eyebrowDay = activeDay === null ? '' : ` · ${formatDayLabel(activeDay)}`;
  const headerTitle = `${tournament.data?.title ?? '대회 운영'}${eyebrowDay}`;
  const stats = `끝남 ${endedCount} · 진행 중 ${liveCount} · 남은 경기 ${remainingCount}`;
  const caption = `${updatedLabel} 기준 · ${refreshStalled ? '새로 고치지 못했어요' : '15초마다 새로 고쳐요'}`;
  const hasPublicLink = publicView !== null && 'href' in publicView;
  const blockedReason = publicView !== null && 'blockedReason' in publicView ? publicView.blockedReason : null;
  const actions = (
    // /admin/live 는 AdminShell 을 건너뛰어 `.tm-admin-shell` 밖이다 — 행동 줄만 어드민 밀도 범위로 감싸 다른 화면의 「설정」과 같은 높이로 맞춘다.
    <div className="tm-admin-scope contents">
      <AdminPageActions
        items={buildOperationsBoardItems({
          expanded: isMdUp,
          publicView,
          canManageStaff: canAssignOperations(role),
          staffHref: `${liveBase}/staff`,
          isRefreshing,
          onOpenScoreboard: () => setScoreboardOpen(true),
          onRefresh: refresh,
        })}
        expanded={
          <>
            <AdminButton
              variant="secondary"
              size="sm"
              onClick={refresh}
              disabled={isRefreshing}
              icon={<RefreshCw size={14} aria-hidden="true" className={isRefreshing ? 'animate-spin' : ''} />}
            >
              새로고침
            </AdminButton>
            {publicView === null ? null : hasPublicLink ? (
              <>
                <ScoreboardEntryButton
                  tournamentId={tournamentId}
                  defaultField={scoreboardDefaultField}
                  className={CONTROL_BUTTON}
                />
                <AdminLinkButton
                  href={publicView.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="secondary"
                  size="sm"
                >
                  참가자 화면 보기
                  <ExternalLink size={14} aria-hidden="true" />
                  <span className="sr-only">(새 탭에서 열려요)</span>
                </AdminLinkButton>
              </>
            ) : (
              <p className="text-[length:var(--font-size-label)] text-[var(--text-body)]">{blockedReason}</p>
            )}
          </>
        }
      />
    </div>
  );

  return (
    <div className="tm-content-enter flex flex-col gap-3">
      {isMdUp ? (
        <OpsPageHeader tournamentTitle={headerTitle} title="운영 보드" description={`${stats} · ${caption}`} action={actions} />
      ) : (
        <OperationsBoardPhoneHeader title={headerTitle} stats={stats} caption={caption} blockedReason={blockedReason} actions={actions} />
      )}

      {refreshStalled ? (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-[var(--tint-orange)] px-3 py-2 text-[length:var(--font-size-label)] text-[var(--orange700)]">
          <TriangleAlert size={16} aria-hidden="true" className="shrink-0" />
          <span>새로 고치지 못했어요. {updatedLabel} 기준 화면이에요.</span>
          <AdminButton variant="ghost" size="sm" onClick={refresh} className="text-[var(--orange700)] hover:bg-[var(--orange50)]">
            다시 시도
          </AdminButton>
        </div>
      ) : null}

      <StageTieNotice ties={ties} decideHref={(poolKey) => stageTieDecideHref(managementBase, poolKey)} />

      {loading ? (
        <div className="overflow-hidden rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
          <AdminListSkeleton rows={6} />
        </div>
      ) : board.isError && !board.data ? (
        <ErrorState message={extractOperatorErrorMessage(board.error, '운영 보드를 불러오지 못했어요.')} onRetry={refresh} />
      ) : cards.length === 0 ? (
        <div className="overflow-hidden rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
          <AdminEmpty
            title="아직 대진이 없어요"
            description="대진을 만들면 여기에서 경기를 운영해요."
            action={
              <AdminLinkButton href={`${managementBase}/bracket`} variant="primary">
                대진 만들기
              </AdminLinkButton>
            }
          />
        </div>
      ) : (
        <>
          {showStaffHint ? (
            <p className="flex items-center gap-2 rounded-xl bg-[var(--tint-orange)] px-3 py-2 text-[length:var(--font-size-label)] text-[var(--orange700)]">
              <TriangleAlert size={16} aria-hidden="true" className="shrink-0" />
              <span>
                구장 담당자가 아직 없어요.{' '}
                <Link href={`${liveBase}/staff`} className="font-semibold underline underline-offset-2">
                  스태프·구장
                </Link>
                에서 배정해요.
              </span>
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 py-2">
            {activeDay !== null ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex items-center overflow-hidden rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)]">
                  <AdminButton
                    variant="ghost"
                    size="sm"
                    aria-label={hasMultiMatchDays ? '이전 경기일' : '전날 보기'}
                    disabled={hasMultiMatchDays ? prevMatchDay === null : false}
                    onClick={() => setPickedDay(hasMultiMatchDays ? prevMatchDay! : shiftDayKey(activeDay, -1))}
                    className="rounded-none px-2"
                  >
                    <ChevronLeft size={16} aria-hidden="true" />
                  </AdminButton>
                  <div className="relative flex min-h-[36px] md:min-h-[32px] md:h-[32px] items-center border-x border-[var(--list-row-border)] px-2.5 hover:bg-[var(--surface-soft)] transition-colors">
                    <Calendar size={14} aria-hidden="true" className="mr-1.5 shrink-0 text-[var(--text-muted)]" />
                    <span className="whitespace-nowrap text-[length:var(--font-size-caption)] font-semibold tabular-nums text-[var(--text-strong)]">
                      {formatDayLabel(activeDay)}
                    </span>
                    <input
                      type="date"
                      aria-label="날짜 이동"
                      value={activeDay}
                      onChange={(event) => {
                        if (event.target.value) setPickedDay(event.target.value);
                      }}
                      className="absolute left-0 top-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </div>
                  <AdminButton
                    variant="ghost"
                    size="sm"
                    aria-label={hasMultiMatchDays ? '다음 경기일' : '다음 날 보기'}
                    disabled={hasMultiMatchDays ? nextMatchDay === null : false}
                    onClick={() => setPickedDay(hasMultiMatchDays ? nextMatchDay! : shiftDayKey(activeDay, 1))}
                    className="rounded-none px-2"
                  >
                    <ChevronRight size={16} aria-hidden="true" />
                  </AdminButton>
                </div>
                {days.includes(todayKey) && activeDay !== todayKey ? (
                  <AdminButton variant="secondary" size="sm" onClick={() => setPickedDay(todayKey)}>
                    오늘
                  </AdminButton>
                ) : !days.includes(todayKey) && activeDay !== todayKey ? (
                  <AdminButton variant="accent" size="sm" onClick={() => setPickedDay(todayKey)}>
                    오늘 일정
                  </AdminButton>
                ) : null}
              </div>
            ) : null}

            {chipColumns.length > 1 ? (
              <FieldChips
                columns={chipColumns}
                mode={multiPick ? 'multi' : 'single'}
                selected={selectedKeys}
                maxSelected={multiPick ? MAX_FIELD_COLUMNS : undefined}
                warningFieldKeys={warningFieldKeys}
                onChange={setFieldPick}
                ariaLabel="구장 고르기"
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="경기 상태 필터">
              {BOARD_STATUS_OPTIONS.map((option) => {
                const active = statusFilter === option.value;
                return (
                  <button
                    key={option.value || 'all'}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(option.value)}
                    className={[
                      'tm-admin-hit relative inline-flex min-h-[36px] md:min-h-[32px] items-center rounded-lg border px-2.5 text-[length:var(--font-size-caption)] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                      active
                        ? 'border-[var(--blue500)] bg-[var(--tint-blue)] text-[var(--blue700)]'
                        : 'border-[var(--list-row-border)] bg-[var(--card-surface)] text-[var(--text-body)] hover:bg-[var(--surface-soft)]',
                    ].join(' ')}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <AdminButton
                variant="secondary"
                size="sm"
                aria-pressed={onlyChecks}
                onClick={() => setOnlyChecks((on) => !on)}
                icon={<TriangleAlert size={14} aria-hidden="true" />}
                className={
                  onlyChecks
                    ? 'border border-[var(--orange500)] bg-[var(--tint-orange)] text-[var(--orange700)] hover:bg-[var(--orange50)]'
                    : 'border border-[var(--list-row-border)] bg-[var(--card-surface)] text-[var(--text-body)]'
                }
              >
                확인할 것 {checkCount}
              </AdminButton>
              {hiddenCheckCount > 0 ? (
                <span className="inline-flex min-h-[36px] md:min-h-[32px] items-center rounded-lg bg-[var(--tint-orange)] px-2.5 text-[length:var(--font-size-caption)] font-semibold tabular-nums text-[var(--orange700)]">
                  전체 {totalCheckCount}건 (다른 구장 {hiddenCheckCount}건)
                </span>
              ) : null}
            </div>
            <div className="ml-auto w-full sm:w-auto sm:min-w-44">
              <SegmentedTabs
                role="tablist"
                ariaLabel="보기 방식"
                size="sm"
                activeId={view}
                onSelect={(id) => setView(id === 'list' ? 'list' : 'timeline')}
                items={[
                  { id: 'timeline', label: '시간표' },
                  { id: 'list', label: '목록' },
                ]}
              />
            </div>
          </div>

          {noDayGames ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3.5 py-2 text-[length:var(--font-size-caption)] text-[var(--text-body)]">
              <span>{activeDay ? `${formatDayLabel(activeDay)}에는 배정된 경기가 없어요.` : '이 날짜에는 배정된 경기가 없어요.'}</span>
              {days.length > 0 ? (
                <AdminButton
                  variant="accent"
                  size="sm"
                  onClick={() => setPickedDay(days[0])}
                >
                  가까운 경기일({formatDayLabel(days[0])})로 돌아가기
                </AdminButton>
              ) : null}
            </div>
          ) : null}

          {shown.length === 0 && noDayGames && view === 'list' ? null : shown.length === 0 && !noDayGames && (onlyChecks || statusFilter !== '' || selectedKeys.length > 0 || view === 'list') ? (
            <div className="overflow-hidden rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
              {onlyChecks || statusFilter !== '' ? (
                <AdminEmpty
                  title={statusFilter !== '' ? '이 상태의 경기가 없어요' : '확인할 것이 없어요'}
                  description={statusFilter !== '' ? '다른 상태를 고르거나 필터를 초기화해 보세요.' : '이 날짜·구장에서는 따로 챙길 경기가 없어요.'}
                  action={
                    <AdminButton
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setOnlyChecks(false);
                        setStatusFilter('');
                      }}
                    >
                      모든 경기 보기
                    </AdminButton>
                  }
                />
              ) : (
                <AdminEmpty title="조건에 맞는 경기가 없어요" description="다른 구장이나 날짜를 골라 보세요." />
              )}
            </div>
          ) : view === 'list' ? (
            <OperationsListView
              cards={[...dayShown, ...unscheduledShown]}
              asTable={isWideTable}
              liveBase={liveBase}
              consoleQuery={consoleQuery}
              onOpenInfo={openInfo}
              onEditFixtureTime={onEditFixtureTime}
            />
          ) : (
            <div
              className={
                isDesktop && unscheduledShown.length > 0
                  ? 'grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[minmax(0,1fr)_300px] lg:items-start'
                  : 'flex flex-col gap-3'
              }
            >
              <div className="min-w-0">
                {isDesktop ? (
                  <OperationsTimeline
                    columns={visibleColumns}
                    cards={dayShown}
                    nowTimeLabel={nowTimeLabel}
                    dayKey={activeDay}
                    canQuickEdit={canQuickEditCalendar}
                    manageFieldsHref={canAssignOperations(role) ? `${liveBase}/staff` : undefined}
                    onRescheduleCard={(fixtureId, target) => void handleQuickReschedule(fixtureId, target)}
                    onSlotClick={canQuickEditCalendar ? (target) => setSlotTarget(target) : undefined}
                    renderCard={renderCalendarCard}
                  />
                ) : (
                  <>
                    {phoneColumn ? (
                      <p className="text-[length:var(--font-size-label)] text-[var(--text-body)]">
                        {`${phoneColumn.name} · ${phoneColumn.staffLine}${phoneColumn.expiresLabel === null ? '' : ` · ${phoneColumn.expiresLabel}`} · 경기 ${phoneColumn.count}`}
                      </p>
                    ) : null}
                    <OperationsPhoneList
                      cards={dayShown}
                      showField={selectedKeys.length === 0 && columnsAll.length > 1}
                      nowTimeLabel={nowTimeLabel}
                      renderCard={renderCard}
                    />
                  </>
                )}
              </div>
              {unscheduledShown.length > 0 ? (
                isDesktop ? (
                  <aside
                    aria-labelledby={bundleHeadingId}
                    className="flex flex-col overflow-hidden rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] lg:sticky lg:top-4 lg:max-h-[710px]"
                  >
                    <div className="border-b border-[var(--list-row-border)] px-3.5 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h2 id={bundleHeadingId} className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                          시간 미정 {unscheduledShown.length}
                        </h2>
                        {canQuickEditCalendar ? (
                          <span className="rounded-md bg-[var(--blue50)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--blue700)]">
                            끌어서 배정
                          </span>
                        ) : null}
                      </div>
                      {canQuickEditCalendar ? (
                        <p className="mt-0.5 text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                          시간표 빈 칸에 놓거나 클릭해 배정해요
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-2 overflow-y-auto overscroll-contain p-2.5">
                      {unscheduledShown.map((card) => {
                        const canDrag =
                          canQuickEditCalendar &&
                          card.state !== 'cancelled' &&
                          card.state !== 'result-done' &&
                          card.state !== 'result-void';
                        return canDrag ? (
                          <div
                            key={card.fixtureId}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', card.fixtureId);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            className="cursor-grab active:cursor-grabbing"
                          >
                            {renderCard(card, true, 'dock')}
                          </div>
                        ) : (
                          renderCard(card, true, 'dock')
                        );
                      })}
                    </div>
                  </aside>
                ) : (
                  <section aria-labelledby={bundleHeadingId} className="flex flex-col gap-2">
                    <h2 id={bundleHeadingId} className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                      시간 미정 {unscheduledShown.length}
                    </h2>
                    <div className="flex flex-col gap-2">
                      {unscheduledShown.map((card) => renderCard(card, true, 'list'))}
                    </div>
                  </section>
                )
              ) : null}
            </div>
          )}
        </>
      )}

      <MatchInfoSheet
        card={infoCard}
        allCards={cards}
        fields={registeredFields}
        canAssignField={canAssignOperations(role)}
        liveBase={liveBase}
        consoleQuery={consoleQuery}
        isLeague={isRegularLeague}
        onEditFixtureTime={onEditFixtureTime}
        onToast={showToast}
        onClose={() => setInfoFixtureId(null)}
      />
      <OpsFixtureTimeSheet card={timeCard} tournamentId={tournamentId} onClose={() => setTimeFixtureId(null)} />
      <OpsCalendarSlotSheet
        slot={slotTarget}
        activeDay={activeDay}
        dayLabel={activeDay ? formatDayLabel(activeDay) : ''}
        cards={cards}
        busy={rescheduleBusy}
        onAssignFixture={(fixtureId, timeLabel) => {
          if (!slotTarget) return;
          void handleQuickReschedule(fixtureId, {
            fieldKey: slotTarget.fieldKey,
            timeLabel: timeLabel ?? slotTarget.timeLabel,
          });
        }}
        onClose={() => setSlotTarget(null)}
      />
      {ConfirmModal}
      <AdminToasts toasts={toasts} onDismiss={dismiss} />
      {scoreboardOpen ? (
        <ScoreboardEntrySheet tournamentId={tournamentId} defaultField={scoreboardDefaultField} onClose={() => setScoreboardOpen(false)} />
      ) : null}
    </div>
  );
}
