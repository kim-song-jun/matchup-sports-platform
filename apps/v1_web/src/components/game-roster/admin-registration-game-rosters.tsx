'use client';

import { ScopedLink as Link } from '@/components/providers/navigation-scope';
import { useEffect, useId, useMemo, useState } from 'react';
import { AlertBanner } from '@/components/v1-ui/primitives';
import { Button } from '@/components/v1-ui/button';
import { MemberUnavailabilitySheet } from '@/components/game-roster/member-unavailability-sheet';
import { useV1AdminMe } from '@/hooks/admin/use-v1-admin-console';
import {
  useV1AdminRegistrationGameRosters,
  useV1ApplyGameRosterBatch,
  type V1TeamRosterCell,
  type V1TeamRosterMatrixGame,
  type V1TeamRosterMatrixPlayer,
} from '@/hooks/use-v1-game-roster';
import { formatTournamentDateTimeShort } from '@/lib/date-utils';
import { rosterPersonLabel } from '@/lib/roster-presentation';
import { disciplineWarningChip } from '@/lib/competition-status';
import { StatusChip } from '@/components/v1-ui/status-chip';
import { gameRosterErrorMessage } from '@/lib/game-roster-errors';
import { gameRosterActorRoleLabel, gameRosterReasonLabel, gameRosterStatusLabel } from '@/lib/v1-status-labels';
import {
  batchFailureRecovery,
  cellKey,
  draftToBatchChanges,
  effectiveStatus,
  isToggleable,
  liveDraft,
  toggleCell,
  type TeamRosterDraft,
} from './game-roster-matrix-draft';

type Notice = { tone: 'info' | 'error'; message: string };

/**
 * 어드민 참가 신청의 팀 행 펼침(Task 179 어드민) — 선수 × 그 대회·리그의 진행한 경기와 시작 전 경기.
 * 종료 경기 칸은 플랫폼 어드민만 빼거나 되돌릴 수 있다. 편집 가능한 칸의 변경을
 * 모아서 팀 일괄 API 한 번으로 저장한다(기록엔 운영자로 남는다).
 * 결장 기간 등록은 플랫폼 어드민만(지원 계정·대회 스태프 불가 — 서버 권한 표와 같다).
 */
export function AdminRegistrationGameRosters({
  tournamentId,
  registrationId,
  teamName,
  correctionHref,
  onDirtyChange,
}: {
  tournamentId: string;
  registrationId: string;
  teamName: string;
  correctionHref: string;
  /** 저장 전 변경 유무 — 펼침을 닫으면 초안이 사라지므로 부모가 닫기 전에 묻는다. 언마운트 때 false. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const matrix = useV1AdminRegistrationGameRosters(tournamentId, registrationId);
  const adminMe = useV1AdminMe();
  const data = matrix.data;
  const batch = useV1ApplyGameRosterBatch(data?.teamId ?? '');
  const [draft, setDraft] = useState<TeamRosterDraft>({});
  const [goalkeepers, setGoalkeepers] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [sheetUserId, setSheetUserId] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const pickerId = useId();

  const changes = useMemo(() => (data === undefined ? [] : draftToBatchChanges(draft, data)), [draft, data]);
  const shownDraft = useMemo(() => (data === undefined ? {} : liveDraft(draft, data)), [draft, data]);
  const roleChanges = useMemo(() => data === undefined ? [] : data.players.flatMap((player) => {
    const value = goalkeepers[player.userId];
    const index = data.games.findIndex((game, i) => (game.goalkeeperEditable ?? game.editable) && player.cells[i] !== undefined && player.cells[i].status !== 'NOT_IN_ROSTER');
    if (value === undefined || index < 0 || value === (player.cells[index]?.goalkeeper ?? false)) return [];
    return [{ gameId: data.games[index].gameId, userId: player.userId, op: 'SET_GOALKEEPER' as const, goalkeeper: value }];
  }), [data, goalkeepers]);
  const pendingCount = changes.length + roleChanges.length;
  const dirty = pendingCount > 0;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  if (matrix.isError) {
    return (
      <div role="alert" className="rounded-xl bg-[var(--red50)] p-4 text-[length:var(--font-size-label)] text-[var(--red700)]">
        <p>{gameRosterErrorMessage(matrix.error, '경기별 명단을 불러오지 못했어요.')}</p>
        <button
          type="button"
          onClick={() => void matrix.refetch()}
          className="mt-3 min-h-[44px] rounded-lg bg-[var(--card-surface)] px-4 font-semibold text-[var(--red700)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          다시 시도
        </button>
      </div>
    );
  }
  if (data === undefined) {
    return <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">경기별 명단을 불러오는 중…</p>;
  }

  const anyEditable = data.games.some((game) => game.editable);
  // 시작 전 경기가 있는데 바꿀 칸이 없으면 보기 권한만 있는 계정이다(지원 계정 등). 종료 경기는 플랫폼 어드민만 바꾼다.
  const usageHint = anyEditable
    ? '칸을 누르면 그 경기에서 빼거나 되돌려요 · '
    : data.games.some((game) => game.gameState === 'SCHEDULED')
      ? '보기 권한만 있어 명단을 바꿀 수 없어요 · '
      : '';
  // 결장 기간은 팀의 모든 대회·리그 경기에 걸린다 — 서버가 플랫폼 어드민(지원 계정 제외)만 허용한다.
  const canRegisterUnavailability =
    data.viewerRole === 'ADMIN' && adminMe.data !== undefined && adminMe.data.adminRole !== 'support';
  const adjustedCount = data.players.reduce(
    (sum, player) => sum + player.cells.filter((cell) => cell.status === 'EXCLUDED' || cell.status === 'UNAVAILABLE').length,
    0,
  );
  const sheetPlayer = data.players.find((player) => player.userId === sheetUserId) ?? null;

  async function save() {
    setNotice(null);
    try {
      await batch.mutateAsync([...changes, ...roleChanges]);
      setDraft({});
      setGoalkeepers({});
      setNotice({ tone: 'info', message: `변경 ${pendingCount}건을 저장했어요.` });
    } catch (caught) {
      const recovery = batchFailureRecovery(caught);
      setDraft(recovery.nextDraft);
      if (recovery.refetch) setGoalkeepers({});
      if (recovery.refetch) void matrix.refetch();
      setNotice({ tone: 'error', message: recovery.message });
    }
  }

  return (
    <section aria-label={`${teamName} 경기별 명단`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">경기별 명단</span>
        <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          경기 {data.games.length}개 · 선수 {data.players.length}명
          <span className="block">GK는 시작 전 경기와 이후 경기에 계속 유지돼요. 여러 명을 지정할 수 있어요.</span>
        </span>
        {adjustedCount > 0 ? <span className="tm-badge tm-badge-sm tm-badge-orange">조정 {adjustedCount}</span> : null}
      </div>
      {notice !== null ? <AlertBanner tone={notice.tone} message={notice.message} /> : null}
      {data.games.length === 0 || data.players.length === 0 ? (
        <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">
          {data.games.length === 0 ? '경기가 없어요.' : '참가 명단이 확정된 경기가 없어요.'}
        </p>
      ) : (
        // 데스크톱 폭 기준 표 — 좁은 화면에서는 표만 가로로 스크롤한다.
        <div className="overflow-x-auto" role="region" aria-label={`${teamName} 선수별 경기 출전 표`} tabIndex={0}>
          <table className="w-full min-w-[640px] border-collapse text-[length:var(--font-size-label)] text-[var(--text-body)]">
            <thead>
              <tr className="border-b border-[var(--border)]">
                <th scope="col" className="sticky left-0 z-[var(--z-raised)] border-r border-[var(--border)] bg-[var(--card-surface)] px-3 py-2 text-left text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                  선수
                </th>
                <th scope="col" className="px-3 py-2 text-left text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">GK</th>
                {data.games.map((game) => (
                  <th key={game.gameId} scope="col" className="px-3 py-2 text-left text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                    {gameColumnLabel(game)}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-left text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                  결장 기간
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {data.players.map((player) => (
                <tr key={player.userId}>
                  <th scope="row" className="sticky left-0 z-[var(--z-raised)] border-r border-[var(--border)] bg-[var(--card-surface)] px-3 py-2 text-left font-semibold text-[var(--text-strong)]">
                    {rosterPersonLabel(player)}
                  </th>
                  <td className="px-3 py-1 align-middle">
                    {(() => {
                      const index = data.games.findIndex((game, i) => (game.goalkeeperEditable ?? game.editable) && player.cells[i] !== undefined && player.cells[i].status !== 'NOT_IN_ROSTER');
                      const firstCell = player.cells.find((cell) => cell.status !== 'NOT_IN_ROSTER');
                      const selected = goalkeepers[player.userId] ?? (index >= 0 ? player.cells[index]?.goalkeeper : firstCell?.goalkeeper) ?? false;
                      return index < 0 ? <span aria-label={selected ? '골키퍼' : '필드 선수'}>{selected ? 'GK' : '—'}</span> : (
                        <Button size="sm" variant={selected ? 'primary' : 'outline'} disabled={batch.isPending}
                          aria-pressed={selected} aria-label={rosterPersonLabel(player) + (selected ? ', 골키퍼 지정 해제' : ' 골키퍼로 지정')}
                          onClick={() => { setNotice(null); setGoalkeepers((current) => ({ ...current, [player.userId]: !selected })); }}
                          className="min-w-[44px]">GK</Button>
                      );
                    })()}
                  </td>
                  {data.games.map((game, index) => {
                    const cell = player.cells[index];
                    return (
                      <td key={game.gameId} className="px-3 py-1 align-middle">
                        {cell === undefined ? null : (
                          <RosterCell
                            game={game}
                            player={player}
                            cell={cell}
                            draft={shownDraft}
                            onToggle={() => {
                              setNotice(null);
                              setDraft((current) => toggleCell(liveDraft(current, data), cell, player.userId));
                            }}
                          />
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 align-middle text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                    {unavailabilitySummary(player)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          {usageHint}개인 기록이 있는 선수는{' '}
          <Link href={correctionHref} className="font-semibold text-[var(--blue700)] underline underline-offset-2">
            결과 고치기
          </Link>
          에서 고쳐요
        </p>
        <div className="flex flex-wrap items-end gap-2">
          {canRegisterUnavailability && data.players.length > 0 ? (
            <>
              <label htmlFor={pickerId} className="sr-only">
                결장 기간을 등록할 선수
              </label>
              <select
                id={pickerId}
                value={sheetUserId}
                onChange={(event) => setSheetUserId(event.target.value)}
                className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">선수 선택</option>
                {data.players
                  .filter((player) => player.accountLinked)
                  .map((player) => (
                    <option key={player.userId} value={player.userId}>
                      {rosterPersonLabel(player)}
                    </option>
                  ))}
              </select>
              <Button variant="outline" size="sm" disabled={sheetPlayer === null} onClick={() => setSheetOpen(true)}>
                결장 기간 등록
              </Button>
            </>
          ) : null}
          {anyEditable ? (
            <Button variant="primary" size="sm" loading={batch.isPending} disabled={pendingCount === 0} onClick={() => void save()}>
              {pendingCount > 0 ? `변경 ${pendingCount}건 저장` : '저장'}
            </Button>
          ) : null}
        </div>
      </div>
      {sheetPlayer !== null ? (
        <MemberUnavailabilitySheet
          open={sheetOpen}
          teamId={data.teamId}
          userId={sheetPlayer.userId}
          displayName={rosterPersonLabel(sheetPlayer)}
          showScheduleCounts={false}
          onClose={() => setSheetOpen(false)}
        />
      ) : null}
    </section>
  );
}

function RosterCell({
  game,
  player,
  cell,
  draft,
  onToggle,
}: {
  game: V1TeamRosterMatrixGame;
  player: V1TeamRosterMatrixPlayer;
  cell: V1TeamRosterCell;
  draft: TeamRosterDraft;
  onToggle: () => void;
}) {
  const status = effectiveStatus(cell, draft, player.userId);
  const changed = cellKey(game.gameId, player.userId) in draft;
  const label = cellLabel(cell, status, changed);
  // 이미 치른 경기 칸의 누적은 그 경기 직전 값이라 경고가 아니다 — 앞으로 뛸 경기에서만 보인다.
  const warning = game.gameState === 'SCHEDULED' ? disciplineWarningChip(cell.cards, game.disciplineRules) : null;
  const content =
    status === 'PARTICIPATING' ? (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span>{label}</span>
        {warning === null ? null : <StatusChip chip={warning} />}
      </span>
    ) : status === 'NOT_IN_ROSTER' ? (
      <span className="text-[var(--text-muted)]">{label}</span>
    ) : (
      <span className={`tm-badge tm-badge-sm ${status === 'SUSPENDED' ? 'tm-badge-red' : 'tm-badge-grey'}`}>{label}</span>
    );
  if (!isToggleable(game, cell)) return content;
  const playing = status === 'PARTICIPATING';
  return (
    <button
      type="button"
      aria-pressed={playing}
      aria-label={`${rosterPersonLabel(player)} ${gameColumnLabel(game)} ${label}, ${playing ? '누르면 빠져요' : '누르면 출전으로 돌아가요'}`}
      onClick={onToggle}
      className="inline-flex min-h-[44px] items-center rounded-lg border-2 border-transparent px-2 text-left transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
      // 저장 전 칸은 점선 테두리("저장 전" 글자와 함께) — outline 은 포커스 링 자리라 쓰지 않는다.
      style={changed ? { borderStyle: 'dashed', borderColor: 'var(--blue500)' } : undefined}
    >
      {content}
    </button>
  );
}

/** 목업 표기: "빠짐 · 부상 · 팀장", "빠짐 · 결장", "출전정지". 저장 전이면 " · 저장 전". */
function cellLabel(cell: V1TeamRosterCell, status: string, changed: boolean): string {
  const statusLabel = gameRosterStatusLabel(status, cell.remainingMatches);
  if (changed) return `${statusLabel} · 저장 전`;
  if (status === 'UNAVAILABLE') return `${gameRosterStatusLabel('EXCLUDED')} · ${statusLabel}`;
  if (status !== 'EXCLUDED') return statusLabel;
  return [statusLabel, gameRosterReasonLabel(cell.reason), gameRosterActorRoleLabel(cell.actorRole)]
    .filter((part) => part !== null)
    .join(' · ');
}

function gameColumnLabel(game: V1TeamRosterMatrixGame): string {
  const when = formatTournamentDateTimeShort(game.scheduledAt) ?? '일정 미정';
  const against = game.opponentName === null ? '상대 미정' : `vs ${game.opponentName}`;
  // 진행한 경기 칸은 기록 명단이라 바꿀 수 없다 — 열 제목에서 먼저 알린다.
  const state = game.gameState === 'ENDED' ? ' · 종료' : game.gameState === 'LIVE' || game.gameState === 'PAUSED' ? ' · 진행 중' : '';
  return `${when} ${against}${state}`;
}

/** 표에는 기간 날짜가 없어 이 경기들에 걸린 결장만 요약한다(기간은 등록 시트에서 본다). */
function unavailabilitySummary(player: V1TeamRosterMatrixPlayer): string {
  const cell = player.cells.find((row) => row.status === 'UNAVAILABLE');
  if (cell === undefined) return '—';
  return [gameRosterStatusLabel('UNAVAILABLE'), gameRosterReasonLabel(cell.reason), gameRosterActorRoleLabel(cell.actorRole)]
    .filter((part) => part !== null)
    .join(' · ');
}
