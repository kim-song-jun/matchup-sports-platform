'use client';
import type { StagePlan } from '@/types/stage-plan';
import { bracketTrackLabel } from '@/lib/bracket-track';

import { useState, useEffect, useRef } from 'react';
import { ScopedLink as Link } from '@/components/providers/navigation-scope';
import { AlertTriangle, X } from 'lucide-react';
import { tournamentInfoHref } from './info-sections';
import { useOptionalTournamentAdmin } from './tournament-admin-context';
import { useV1AdminTournamentRegistrations, useV1AdminTournamentPlayers, useV1AdminTournamentAwards, useV1SetTournamentAwards, useV1AdminTournamentPlayerRecords, useV1AdminTournamentAwardSets, useV1SetTournamentAwardSets } from '@/hooks/admin/use-v1-admin-tournaments';
import { AdminButton, AdminEmpty, AdminSelect, AdminTableSkeleton } from '@/components/admin';
import { AwardRecommendationChips, type AwardRecommendation } from '@/components/admin/award-recommendation-chips';
import { useUnsavedChangesGuard } from '@/components/v1-ui/use-unsaved-changes-guard';
import type { V1TournamentAwardIconKey, V1TournamentAwardSetInput } from '@/types/api';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { legacyAwardIconKey, TOURNAMENT_AWARD_ICON_OPTIONS, TournamentAwardIcon } from '@/components/tournaments/tournament-award-icon';
import { EntityPicker, type EntityPickerItem } from '@/components/admin/entity-picker';
import { randomUuid } from '@/lib/uuid';
import { rosterPersonLabel } from '@/lib/roster-presentation';
import { PrizeBreakdownEditor, createPrizeRowId, serializeTournamentPrizeRows, type TournamentPrizeRow } from '@/components/admin/tournaments/prize-breakdown-editor';
import { parsePrizeRows } from '@/lib/prize-breakdown';


// ── Tab: Individual Awards ────────────────────────────────────────────────

type AwardForm = { awardType: string; awardLabel: string; iconKey: V1TournamentAwardIconKey; recipientName: string; recipientUserId: string; teamName: string; note: string; bracketTrack: string };
type AwardSetDraft = { prizePool: string; prizeSummary: string; prizeRows: TournamentPrizeRow[] };

function serializeAwardSetDrafts(drafts: Record<string, AwardSetDraft>, tracks: string[]): string {
  const keys = [...new Set([...tracks, ...Object.keys(drafts)])].sort();
  return JSON.stringify(
    keys.map((key) => {
      const draft = drafts[key];
      return [
        key,
        draft?.prizePool ?? '',
        draft?.prizeSummary ?? '',
        (draft?.prizeRows ?? []).map((row) => [row.label, row.value]),
      ];
    }),
  );
}

function isAwardRowIncomplete(row: AwardForm): boolean {
  return !row.awardLabel.trim() || !row.teamName.trim() || !row.recipientName.trim() || !row.recipientUserId;
}

function isRecommendationPicked(rows: readonly AwardForm[], recommendation: AwardRecommendation): boolean {
  const expectedLabel = recommendation.kind === 'goals' ? '득점왕' : '도움왕';
  const { row } = recommendation;
  return rows.some((existing) => {
    if (existing.awardLabel.trim() !== expectedLabel) return false;
    if (row.userId && existing.recipientUserId) return existing.recipientUserId === row.userId;
    return existing.recipientName.trim() === row.name.trim() && existing.teamName.trim() === (row.teamName ?? '').trim();
  });
}

export function AwardsTab({
  tournamentId,
  canWrite,
  allowSplitAwards = false,
  finalTracks = ['upper', 'lower'],
  stagePlan,
  showToast,
}: {
  readonly tournamentId: string;
  readonly canWrite: boolean;
  readonly allowSplitAwards?: boolean;
  readonly finalTracks?: string[];
  readonly stagePlan?: StagePlan | null;
  readonly showToast: (msg: string, v?: 'success' | 'error') => void;
}) {
  const setAwards = useV1SetTournamentAwards(tournamentId);
  const setAwardSets = useV1SetTournamentAwardSets(tournamentId);
  const { data: savedAwardSets, isPending: awardSetsPending, isError: awardSetsError, refetch: refetchAwardSets } = useV1AdminTournamentAwardSets(tournamentId, allowSplitAwards);
  const {
    data: savedAwards,
    isPending: awardsPending,
    isError: awardsError,
    refetch: refetchAwards,
  } = useV1AdminTournamentAwards(tournamentId);
  const { data: awardRegData } = useV1AdminTournamentRegistrations(tournamentId);
  // EntityPicker 어댑터 — 소속 팀 선택지(제출은 계속 teamName 문자열)
  const awardTeamItems: EntityPickerItem[] = (awardRegData?.items ?? [])
    .filter((r) => r.status === 'confirmed')
    .map((r) => ({ id: r.id, label: r.teamName ?? r.teamId }));

  // 저장되지 않은 기본 어워드를 강제로 만들지 않는다. 관리자가 추가한 항목만 저장·표시한다.
  const adminCtx = useOptionalTournamentAdmin();
  const [rows, setRows] = useState<AwardForm[]>([]);
  const [savedRowsSnapshot, setSavedRowsSnapshot] = useState('[]');
  const [showValidation, setShowValidation] = useState(false);
  const pendingFocusAwardTypeRef = useRef<string | null>(null);
  const rowTitleInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // 기존 저장된 어워드 로드 — 어드민 대회 상세 응답에는 awards가 없어
  // GET /admin/tournaments/:id/awards 로 별도 하이드레이션한다
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!savedAwards || loaded) return;
    const mapped = savedAwards.map((award) => ({
      awardType: award.awardType,
      awardLabel: award.awardLabel,
      iconKey: award.iconKey ?? legacyAwardIconKey(award.awardType),
      recipientName: award.recipientName,
      recipientUserId: award.recipientUserId ?? '',
      teamName: award.teamName ?? '',
      note: award.note ?? '',
      bracketTrack: award.bracketTrack ?? 'overall',
    }));
    setRows(mapped);
    setSavedRowsSnapshot(JSON.stringify(mapped));
    setLoaded(true);
  }, [loaded, savedAwards]);

  const emptyAwardSetDraft = (): AwardSetDraft => ({ prizePool: '', prizeSummary: '', prizeRows: [] });
  const [awardSetDrafts, setAwardSetDrafts] = useState<Record<string, AwardSetDraft>>({ upper: emptyAwardSetDraft(), lower: emptyAwardSetDraft() });
  const [savedAwardSetsSnapshot, setSavedAwardSetsSnapshot] = useState('');
  const [awardSetsLoaded, setAwardSetsLoaded] = useState(false);
  const [activeAwardSet, setActiveAwardSet] = useState<string>(finalTracks[0] ?? '');
  useEffect(() => {
    if (!savedAwardSets || awardSetsLoaded) return;
    const drafts: Record<string, AwardSetDraft> = Object.fromEntries(finalTracks.map(track => [track, emptyAwardSetDraft()]));
    for (const awardSet of savedAwardSets) {
      drafts[awardSet.bracketTrack] = {
        prizePool: awardSet.prizePool === null ? '' : String(awardSet.prizePool),
        prizeSummary: awardSet.prizeSummary ?? '',
        prizeRows: parsePrizeRows(awardSet.prizeBreakdown ?? '').map((row) => ({ id: createPrizeRowId(), label: row.label, value: row.amount })),
      };
    }
    setAwardSetDrafts(drafts);
    setSavedAwardSetsSnapshot(serializeAwardSetDrafts(drafts, finalTracks));
    setAwardSetsLoaded(true);
  }, [awardSetsLoaded, finalTracks, savedAwardSets]);

  const awardSetsDirty = allowSplitAwards && awardSetsLoaded && serializeAwardSetDrafts(awardSetDrafts, finalTracks) !== savedAwardSetsSnapshot;
  const personalAwardsDirty = loaded && JSON.stringify(rows) !== savedRowsSnapshot;
  const { UnsavedChangesModal } = useUnsavedChangesGuard(personalAwardsDirty || awardSetsDirty);

  useEffect(() => {
    const targetType = pendingFocusAwardTypeRef.current;
    if (!targetType) return;
    const targetEl = rowTitleInputRefs.current[targetType];
    if (!targetEl) return;
    pendingFocusAwardTypeRef.current = null;
    targetEl.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    targetEl.focus();
  }, [rows]);

  const update = (idx: number, field: keyof AwardForm, value: string) => {
    setRows((prev) => prev.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  };

  const addRow = () => {
    // Date.now()만으로는 같은 ms의 연속 추가가 같은 awardType이 돼 DB unique
    // (@@unique([tournamentId, awardType])) 위반으로 저장이 실패한다(리뷰 지적).
    // randomUuid()는 crypto.randomUUID 부재 WebView(Capacitor 구형)까지 흡수하는 헬퍼다.
    const awardType = `custom_${randomUuid()}`;
    pendingFocusAwardTypeRef.current = awardType;
    setRows((prev) => [...prev, { awardType, awardLabel: '', iconKey: 'trophy', recipientName: '', recipientUserId: '', teamName: '', note: '', bracketTrack: 'overall' }]);
  };

  // 회고 STATS-3 — 추천 근거 chip. 비게이팅 어드민 랭킹이라 미동의 1위도 그대로
  // 보인다(공개 랭킹을 쓰면 틀린 추천이 된다). chip을 탭하면 아는 값(이름·계정·
  // 소속팀)이 미리 채워진 항목이 추가된다 — 계정 미연결 후보는 recipientUserId가
  // 비어 저장 전 명단 picker로 채워야 하고, 그 필수 검증은 기존 handleSave가 한다.
  // 읽기 전용 접속(canWrite=false)은 chip을 렌더하지 않으므로 조회도 걸지 않는다.
  const [recordScope, setRecordScope] = useState('');
  const [scopeKind, scopeKey] = recordScope.split(':');
  const playerRecords = useV1AdminTournamentPlayerRecords(canWrite ? tournamentId : '', scopeKind === 'stage' ? { stageKey: scopeKey } : scopeKind === 'pool' ? { poolKey: scopeKey } : {});
  const addRecommendedRow = (recommendation: AwardRecommendation) => {
    const { kind, row } = recommendation;
    setRows((prev) => {
      if (isRecommendationPicked(prev, recommendation)) return prev;
      const awardType = `custom_${randomUuid()}`;
      pendingFocusAwardTypeRef.current = awardType;
      return [
        ...prev,
        {
          awardType,
          awardLabel: kind === 'goals' ? '득점왕' : '도움왕',
          iconKey: kind === 'goals' ? 'goal' : 'handshake',
          recipientName: row.name,
          recipientUserId: row.userId ?? '',
          teamName: row.teamName ?? '',
          note: '',
          bracketTrack: 'overall',
        },
      ];
    });
  };

  const removeRow = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = () => {
    const incompleteRow = rows.find(isAwardRowIncomplete);
    if (incompleteRow) {
      setShowValidation(true);
      showToast('각 항목의 어워드명, 소속 팀, 수상자를 모두 선택해 주세요.', 'error');
      return;
    }
    setShowValidation(false);
    const awards = rows
      .map((r, i) => ({ ...r, awardLabel: r.awardLabel.trim(), recipientName: r.recipientName.trim(), teamName: r.teamName.trim() || undefined, note: r.note.trim() || undefined, sortOrder: i }));
    setAwards.mutate(awards, {
      onSuccess: () => {
        setSavedRowsSnapshot(JSON.stringify(rows));
        showToast('개인 어워드가 저장됐어요.', 'success');
      },
      onError: (err) => showToast(extractOperatorErrorMessage(err, '개인 어워드를 저장하지 못했어요.'), 'error'),
    });
  };

  const saveAwardSets = () => {
    const awardSets: V1TournamentAwardSetInput[] = ([...new Set([...finalTracks, ...Object.keys(awardSetDrafts)])]).flatMap((bracketTrack) => {
      const draft = awardSetDrafts[bracketTrack] ?? emptyAwardSetDraft();
      const pool = draft.prizePool.trim();
      const summary = draft.prizeSummary.trim();
      const breakdown = serializeTournamentPrizeRows(draft.prizeRows);
      if (pool === '' && summary === '' && breakdown === '') return [];
      return {
        bracketTrack,
        prizePool: pool === '' ? null : Math.floor(Number(pool)),
        prizeSummary: summary || null,
        prizeBreakdown: breakdown || null,
      };
    });
    const invalid = awardSets.find((awardSet) => typeof awardSet.prizePool === 'number' && (!Number.isFinite(awardSet.prizePool) || awardSet.prizePool < 0));
    if (invalid) {
      showToast('총상금은 0 이상의 숫자로 입력해 주세요.', 'error');
      return;
    }
    setAwardSets.mutate(awardSets, {
      onSuccess: () => {
        setSavedAwardSetsSnapshot(serializeAwardSetDrafts(awardSetDrafts, finalTracks));
        showToast('토너먼트 시상을 저장했어요.', 'success');
      },
      onError: (error) => showToast(extractOperatorErrorMessage(error, '결선 시상을 저장하지 못했어요.'), 'error'),
    });
  };

  // 형제 탭(통계)과 같은 로딩·에러 가드 — 이 가드가 없어 조회 실패 시
  // 스켈레톤도 에러도 없는 무설명 빈 화면이 영구히 남았다.
  if (awardsPending) {
    return <AdminTableSkeleton rows={4} cols={3} />;
  }
  if (awardsError) {
    return (
      <AdminEmpty
        title="개인 어워드를 불러오지 못했어요."
        action={
          <AdminButton variant="secondary" size="md" onClick={() => void refetchAwards()}>
            다시 시도
          </AdminButton>
        }
      />
    );
  }

  return (
    <div className="tm-content-enter">
      {UnsavedChangesModal}
      {allowSplitAwards ? <section aria-label="팀 시상 안내" className="mb-8 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4">
        <div className="mb-4">
          <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">팀 시상 안내</h3>
          <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            대회 전체 시상은 「
            <Link
              href={tournamentInfoHref(tournamentId, 'public', adminCtx?.basePath)}
              className="font-semibold text-[var(--blue700)] underline underline-offset-2"
            >
              대회 정보
            </Link>
            」에서 정해요.
          </p>
        </div>
        {awardSetsPending ? <AdminTableSkeleton rows={3} cols={2} /> : awardSetsError ? (
          <AdminEmpty title="결선 시상 안내를 불러오지 못했어요." action={<AdminButton variant="secondary" size="md" onClick={() => void refetchAwardSets()}>다시 시도</AdminButton>} />
        ) : (
          <>
            <label htmlFor="award-set-track" className="mb-2 block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">편집할 결선</label>
            <div className="mb-4">
              <AdminSelect
                id="award-set-track"
                fullWidth
                value={activeAwardSet}
                onChange={setActiveAwardSet}
                disabled={setAwardSets.isPending}
                options={finalTracks.map((track) => ({ value: track, label: bracketTrackLabel(track, stagePlan) ?? '' }))}
              />
            </div>
            <PrizeBreakdownEditor
              rows={(awardSetDrafts[activeAwardSet] ?? emptyAwardSetDraft()).prizeRows}
              onChange={(prizeRows) => setAwardSetDrafts((current) => ({ ...current, [activeAwardSet]: { ...(current[activeAwardSet] ?? emptyAwardSetDraft()), prizeRows } }))}
              prizePool={(awardSetDrafts[activeAwardSet] ?? emptyAwardSetDraft()).prizePool}
              onPrizePoolChange={(prizePool) => setAwardSetDrafts((current) => ({ ...current, [activeAwardSet]: { ...(current[activeAwardSet] ?? emptyAwardSetDraft()), prizePool } }))}
              disabled={!canWrite || setAwardSets.isPending}
            />
            <label htmlFor="award-set-summary" className="mt-4 mb-1 block text-[length:var(--font-size-caption)] text-[var(--text-body)]">시상 안내</label>
            <textarea id="award-set-summary" rows={2} maxLength={500} value={(awardSetDrafts[activeAwardSet] ?? emptyAwardSetDraft()).prizeSummary} onChange={(event) => setAwardSetDrafts((current) => ({ ...current, [activeAwardSet]: { ...(current[activeAwardSet] ?? emptyAwardSetDraft()), prizeSummary: event.target.value } }))} disabled={!canWrite || setAwardSets.isPending} className="w-full rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-3 text-[length:var(--font-size-input)] text-[var(--text-strong)]" />
            {canWrite ? (
              <div className="mt-4 flex flex-col gap-2 sm:items-end">
                {awardSetsDirty ? (
                  <p role="status" className="text-[length:var(--font-size-caption)] text-[var(--orange700)]">
                    저장하지 않은 변경사항이 있어요.
                  </p>
                ) : null}
                <AdminButton variant="primary" size="md" onClick={saveAwardSets} disabled={setAwardSets.isPending || !awardSetsLoaded} className="w-full sm:w-auto">
                  {setAwardSets.isPending ? '저장 중…' : finalTracks.every(track => track === 'upper' || track === 'lower') ? '상·하위 시상 저장' : '토너먼트 시상 저장'}
                </AdminButton>
              </div>
            ) : null}
          </>
        )}
      </section> : null}
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">개인 어워드</h3>
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mt-0.5">시상·리뷰 화면에 보여요.</p>
        </div>
        {canWrite && (
          <AdminButton variant="secondary" size="sm" onClick={addRow}>+ 항목 추가</AdminButton>
        )}
      </div>

      {canWrite && (
        <div>
        {stagePlan && (
          <div className="mb-3">
            <AdminSelect
              label="수상 추천 기록 범위"
              value={recordScope}
              onChange={setRecordScope}
              options={[
                { value: '', label: '대회 전체 · 누적 기록' },
                ...stagePlan.stages.flatMap((stage) => [
                  { value: `stage:${stage.key}`, label: `${stage.name} 전체` },
                  ...stage.pools.map((pool) => ({
                    value: `pool:${pool.key}`,
                    label: `${stage.name} · ${pool.name}`,
                  })),
                ]),
              ]}
            />
          </div>
        )}
        <AwardRecommendationChips
          goals={playerRecords.data?.goals}
          assists={playerRecords.data?.assists}
          isPending={playerRecords.isPending}
          isError={playerRecords.isError}
          isPicked={(recommendation) => isRecommendationPicked(rows, recommendation)}
          onRetry={() => void playerRecords.refetch()}
          onPick={addRecommendedRow}
        />
        </div>
      )}

      <div className="flex flex-col gap-3">
        {loaded && rows.length === 0 && (
          <div className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-5 text-center">
            <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">등록된 개인 어워드가 없어요.</p>
            {canWrite ? null : <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">아직 등록된 시상 내역이 없어요.</p>}
          </div>
        )}
        {canWrite
          ? rows.map((row, idx) => (
              <AwardRow
                key={row.awardType}
                idx={idx}
                row={row}
                invalid={showValidation && isAwardRowIncomplete(row)}
                titleInputRef={(el) => {
                  if (el) rowTitleInputRefs.current[row.awardType] = el;
                  else delete rowTitleInputRefs.current[row.awardType];
                }}
                update={update}
                removeRow={removeRow}
                tournamentId={tournamentId}
                teamItems={awardTeamItems}
                allowSplitAwards={allowSplitAwards}
                finalTracks={finalTracks}
                stagePlan={stagePlan}
              />
            ))
          : rows.map((row) => <AwardRowReadOnly key={row.awardType} row={row} stagePlan={stagePlan} />)}
      </div>

      <div
        className={
          personalAwardsDirty
            ? 'sticky bottom-4 z-[var(--z-raised)] mt-4 rounded-2xl border border-[var(--blue500)]/30 bg-[var(--card-surface)]/95 p-4 shadow-lg backdrop-blur-sm'
            : 'mt-4 pt-4 border-t border-[var(--border)]'
        }
      >
        {canWrite ? (
          <div className="flex flex-col gap-2 sm:items-end">
            {personalAwardsDirty ? (
              <p role="status" className="text-[length:var(--font-size-caption)] text-[var(--orange700)]">
                저장하지 않은 변경사항이 있어요.
              </p>
            ) : null}
            <AdminButton
              variant="primary"
              size="md"
              onClick={handleSave}
              disabled={setAwards.isPending}
              className="w-full sm:w-auto sm:min-w-[140px]"
            >
              {setAwards.isPending ? '저장 중…' : '어워드 저장'}
            </AdminButton>
          </div>
        ) : (
          <p
            className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]"
            role="status"
          >
            조회 전용 권한으로 접속했어요. 시상 내역을 수정하려면 운영 권한이 필요해요.
          </p>
        )}
      </div>
    </div>
  );
}

// ── 조회 전용 어워드 행 ────────────────────────────────────────────────
function AwardRowReadOnly({ row, stagePlan }: { readonly row: AwardForm; stagePlan?: StagePlan | null }) {
  return (
    <div className="border border-[var(--list-row-border)] rounded-xl p-3 bg-[var(--card-surface)]">
      <div className="flex items-center gap-2">
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--list-row-border)] bg-[var(--surface-soft)]" aria-hidden="true">
          <TournamentAwardIcon iconKey={row.iconKey} />
        </span>
        <div className="min-w-0">
          <p className="text-[length:var(--font-size-label)] font-bold text-[var(--text-strong)] truncate">{row.awardLabel} · {bracketTrackLabel(row.bracketTrack, stagePlan) ?? '전체'}</p>
          <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)] truncate">
            {row.recipientName}
            {row.teamName ? ` · ${row.teamName}` : ''}
          </p>
        </div>
      </div>
      {row.note && (
        <p className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)] leading-relaxed whitespace-pre-wrap">{row.note}</p>
      )}
    </div>
  );
}

// ── AwardsTab 행 컴포넌트 ────────────────────────────────────────────────
// 팀이 선택된 행만 useV1AdminTournamentPlayers로 로스터를 조회해야 하므로(훅 규칙상
// 조건/루프 내 훅 호출 금지) rows.map 내부가 아닌 별도 컴포넌트로 분리한다.
function AwardRow({
  idx,
  row,
  invalid = false,
  titleInputRef,
  update,
  removeRow,
  tournamentId,
  teamItems,
  allowSplitAwards,
  finalTracks,
  stagePlan,
}: {
  idx: number;
  row: AwardForm;
  invalid?: boolean;
  titleInputRef?: (el: HTMLInputElement | null) => void;
  update: (idx: number, field: keyof AwardForm, value: string) => void;
  removeRow: (idx: number) => void;
  tournamentId: string;
  teamItems: EntityPickerItem[];
  allowSplitAwards: boolean;
  finalTracks: string[];
  stagePlan?: StagePlan | null;
}) {
  const teamNameTrimmed = row.teamName.trim();
  const selectedTeamItem: EntityPickerItem | null = teamNameTrimmed
    ? (teamItems.find((it) => it.label === row.teamName) ?? { id: '', label: row.teamName })
    : null;
  const selectedRegistrationId = selectedTeamItem?.id ?? '';

  // 어드민 화면이므로 어드민 엔드포인트를 쓴다. 소비자 엔드포인트는 "그 팀의 멤버인가" 를
  // 검사하므로, 자기가 속하지 않은 참가팀을 고른 어드민에게는 403 이 떨어진다. 그런데 화면은
  // 그 에러를 따로 보여주지 않고 빈 목록으로 처리해서 "명단에 선수가 없다" 처럼 보였다.
  const {
    data: roster,
    isFetching: rosterFetching,
    isError: rosterError,
    refetch: refetchRoster,
  } = useV1AdminTournamentPlayers(selectedRegistrationId);
  const players = roster?.players ?? [];
  // 다른 운영 화면과 같은 `실명 (닉네임)` 으로 고른다. 닉네임이 없으면 실명만.
  const playerItems: EntityPickerItem[] = players.map((p) => ({
    id: p.userId,
    label: p.nickname ? rosterPersonLabel({ realName: p.realName, displayName: p.nickname }) : p.realName,
  }));
  const recipientValue: EntityPickerItem | null = row.recipientName
    ? (playerItems.find((it) => it.id === row.recipientUserId) ?? { id: row.recipientUserId, label: row.recipientName })
    : null;
  const unlinkedRecipient = Boolean(row.recipientName.trim() && !row.recipientUserId);

  return (
    <div
      className={[
        'rounded-xl border p-3 bg-[var(--card-surface)] transition-colors',
        invalid ? 'border-[var(--red500)] bg-[var(--red50)]/20' : 'border-[var(--list-row-border)]',
      ].join(' ')}
    >
      <div className="flex items-center gap-2 mb-2">
        <input
          ref={titleInputRef}
          type="text"
          value={row.awardLabel}
          onChange={(e) => update(idx, 'awardLabel', e.target.value)}
          placeholder="어워드명 (예: MVP)"
          aria-invalid={invalid && !row.awardLabel.trim() ? true : undefined}
          className="min-w-0 flex-1 text-[length:var(--font-size-input)] font-semibold border border-[var(--list-row-border)] bg-[var(--card-surface)] rounded-xl px-3 py-2 text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--blue500)] focus:ring-2 focus:ring-[var(--blue500)]/20"
        />
        {/* 파괴적 동작이므로 손가락으로 정확히 누를 수 있어야 한다 — 히트 영역 44px. */}
        <button type="button" onClick={() => removeRow(idx)} className="text-[var(--text-muted)] hover:text-[var(--red700)] inline-flex items-center justify-center min-h-11 min-w-11 shrink-0 rounded-lg hover:bg-[var(--red50)] transition-colors" aria-label="항목 삭제"><X size={16} /></button>
      </div>
      <div className="mb-2">
        <label htmlFor={`award-icon-${idx}`} className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-1 block">아이콘</label>
        <div className="flex items-center gap-2">
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--list-row-border)] bg-[var(--surface-soft)]" aria-hidden="true">
            <TournamentAwardIcon iconKey={row.iconKey} />
          </span>
          <AdminSelect
            id={`award-icon-${idx}`}
            fullWidth
            value={row.iconKey}
            onChange={(val) => update(idx, 'iconKey', val)}
            options={TOURNAMENT_AWARD_ICON_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          />
        </div>
      </div>
      {allowSplitAwards ? (
        <div className="mb-2">
          <label htmlFor={`award-track-${idx}`} className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-1 block">수상 범위</label>
          <AdminSelect
            id={`award-track-${idx}`}
            fullWidth
            value={row.bracketTrack}
            onChange={(val) => update(idx, 'bracketTrack', val)}
            options={[
              { value: 'overall', label: '대회 전체' },
              ...[...new Set([...finalTracks, ...(row.bracketTrack !== 'overall' ? [row.bracketTrack] : [])])].map((track) => ({
                value: track,
                label: bracketTrackLabel(track, stagePlan) ?? '',
              })),
            ]}
          />
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <label htmlFor={`award-team-${idx}`} className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-1 block">소속 팀 *</label>
          <EntityPicker
            id={`award-team-${idx}`}
            value={selectedTeamItem}
            onChange={(item) => {
              update(idx, 'teamName', item?.label ?? '');
              update(idx, 'recipientName', '');
              update(idx, 'recipientUserId', '');
            }}
            items={teamItems}
            placeholder="참가 팀에서 선택"
          />
        </div>
        <div>
          <label htmlFor={`award-recipient-${idx}`} className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-1 block">수상자 이름 *</label>
          <EntityPicker
            id={`award-recipient-${idx}`}
            value={recipientValue}
            onChange={(item) => {
              // 저장하는 수상자 이름은 예전처럼 등록 실명이다 — 고를 때 보이는 라벨(`실명 (닉네임)`)을 저장하지 않는다.
              update(idx, 'recipientName', item ? (players.find((p) => p.userId === item.id)?.realName ?? item.label) : '');
              update(idx, 'recipientUserId', item?.id ?? '');
            }}
            items={playerItems}
            loading={!!selectedRegistrationId && rosterFetching}
            placeholder="명단에서 선택"
            emptyText={selectedRegistrationId ? '명단에 없는 선수예요' : '검색 결과가 없어요'}
          />
          {!teamNameTrimmed && (
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mt-1">소속 팀을 먼저 선택하면 명단에서 고를 수 있어요</p>
          )}
          {unlinkedRecipient ? (
            <p className="mt-1.5 inline-flex items-start gap-1.5 rounded-lg bg-[var(--orange50)] px-2.5 py-1.5 text-[length:var(--font-size-caption)] font-medium text-[var(--orange700)]">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>계정이 연결되지 않은 기록이에요 — 명단에서 선수를 다시 선택해 주세요</span>
            </p>
          ) : null}
          {selectedRegistrationId && rosterError ? (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--red50)] px-2.5 py-1.5 text-[length:var(--font-size-caption)] text-[var(--red700)]">
              <span>선수 명단을 불러오지 못했어요.</span>
              <AdminButton variant="secondary" size="sm" onClick={() => void refetchRoster()}>
                다시 시도
              </AdminButton>
            </div>
          ) : null}
        </div>
      </div>
      {invalid ? (
        <p className="mt-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--red700)]">
          어워드명 · 소속 팀 · 계정이 연결된 수상자를 모두 입력해 주세요.
        </p>
      ) : null}
      {row.note !== undefined && (
        <div className="mt-2">
          <input
            type="text"
            value={row.note}
            onChange={(e) => update(idx, 'note', e.target.value)}
            placeholder="비고 (선택, 예: 3골 1어시스트)"
            className="w-full text-[length:var(--font-size-input)] border border-[var(--list-row-border)] rounded-xl px-3 py-2 bg-[var(--card-surface)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--blue500)] focus:ring-2 focus:ring-[var(--blue500)]/20"
          />
        </div>
      )}
    </div>
  );
}
