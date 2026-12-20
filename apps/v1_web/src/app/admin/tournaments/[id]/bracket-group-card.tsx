'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeftRight, Check, ChevronRight, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { EntityPicker, type EntityPickerItem } from '@/components/admin/entity-picker';
import { AdminButton, AdminDataTable, AdminEmpty, type AdminTableColumn } from '@/components/admin';
import { byeRound } from '@/lib/tournament-bracket-rounds';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { registrationIdsBlockedForGroup, registrationIdsInOppositeFinalStage } from '@/lib/bracket-group-enrollment';
import type { useV1AssignGroupTeam, useV1CreateFixture, useV1CreateBracketBye } from '@/hooks/admin/use-v1-admin-tournaments';
import type { V1AdminBracketFixture, V1AdminBracketGroup, V1AdminBracketStanding, V1AdminBracketSlot } from '@/types/api';
import { ByeSideControl } from '@/components/admin/bracket-canvas/bye-side-control';
import { computeQualifyingShortlist, groupAssignedTeamIds, isGroupReady } from './bracket-group-helpers';
import { inputCls } from './bracket-shared-styles';

// ── 팀 스테이징 피커: 검색/추천으로 담아뒀다가 한 번에 일괄 배정 ────────────────
// EntityPicker 자체는 6개 무관 화면이 쓰는 공유 컴포넌트라(회귀 리스크) 다중선택 모드를
// 그 안에 넣지 않고, 단건 선택 EntityPicker를 감싸 "선택 즉시 칩으로 담고 초기화"하는
// 방식으로 다중 배정을 흉내낸다.
function TeamStagingPicker({
  pickerId,
  suggestedTeams,
  searchPoolItems,
  isSubmitting,
  onBatchAssign,
}: {
  pickerId: string;
  suggestedTeams: EntityPickerItem[];
  searchPoolItems: EntityPickerItem[];
  isSubmitting: boolean;
  onBatchAssign: (registrationIds: string[]) => void;
}) {
  const [stagedIds, setStagedIds] = useState<string[]>([]);
  const [manualSearchOpen, setManualSearchOpen] = useState(suggestedTeams.length === 0);
  const [pickerValue, setPickerValue] = useState<EntityPickerItem | null>(null);

  const labelById = new Map<string, string>();
  for (const it of suggestedTeams) labelById.set(it.id, it.label);
  for (const it of searchPoolItems) labelById.set(it.id, it.label);

  const stagedSet = new Set(stagedIds);
  const availableSuggested = suggestedTeams.filter((t) => !stagedSet.has(t.id));
  const searchItems = searchPoolItems.filter((t) => !stagedSet.has(t.id));

  function addStaged(id: string) {
    setStagedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }
  function removeStaged(id: string) {
    setStagedIds((prev) => prev.filter((x) => x !== id));
  }

  return (
    <div className="flex flex-col gap-3">
      {suggestedTeams.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            예선 상위 진출팀이에요. 목록에 없으면 직접 검색해서 담아 보세요.
          </p>
          {availableSuggested.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {availableSuggested.map((t) => (
                <AdminButton
                  key={t.id}
                  variant="accent"
                  size="sm"
                  onClick={() => addStaged(t.id)}
                  disabled={isSubmitting}
                  icon={<Plus size={12} aria-hidden="true" />}
                  className="rounded-full border border-[var(--tint-blue-border)]"
                >
                  {t.label}
                </AdminButton>
              ))}
            </div>
          )}
        </div>
      )}

      {manualSearchOpen ? (
        <div className="flex flex-col gap-1">
          {suggestedTeams.length > 0 && (
            <label htmlFor={pickerId} className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">
              다른 팀 검색
            </label>
          )}
          <EntityPicker
            id={pickerId}
            value={pickerValue}
            onChange={(item) => {
              if (item) addStaged(item.id);
              setPickerValue(null);
            }}
            items={searchItems}
            disabled={isSubmitting}
            placeholder="팀 검색"
          />
        </div>
      ) : (
        <AdminButton
          variant="ghost"
          size="sm"
          onClick={() => setManualSearchOpen(true)}
          className="self-start text-[var(--blue700)]"
        >
          다른 팀 검색
        </AdminButton>
      )}

      {stagedIds.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="담은 팀">
          {stagedIds.map((id) => (
            <span
              key={id}
              className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full bg-[var(--surface-soft)] text-[length:var(--font-size-caption)] text-[var(--text-body)]"
            >
              {labelById.get(id) ?? id}
              <button
                type="button"
                onClick={() => removeStaged(id)}
                aria-label={`${labelById.get(id) ?? '팀'} 담기 취소`}
                className="inline-flex items-center justify-center w-[20px] h-[20px] rounded-full text-[var(--text-muted)] hover:text-[var(--red700)] hover:bg-[var(--red50)] transition-colors"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      {stagedIds.length > 0 && (
        <AdminButton
          variant="primary"
          size="md"
          onClick={() => {
            onBatchAssign(stagedIds);
            setStagedIds([]);
          }}
          disabled={isSubmitting}
          className="self-start"
        >
          {stagedIds.length}팀 배정
        </AdminButton>
      )}
    </div>
  );
}

// ── 조 카드 ────────────────────────────────────────────────────────────────

interface BracketGroupCardProps {
  tournamentId?: string;
  slots?: V1AdminBracketSlot[];
  group: V1AdminBracketGroup;
  allGroups: V1AdminBracketGroup[];
  allStandings: V1AdminBracketStanding[];
  /** 이 대회 전체 픽스처(카드 내부에서 group.id로 필터) — 준비완료 판정·라운드 중복배정 감지용 */
  fixtures: V1AdminBracketFixture[];
  confirmedTeamItems: EntityPickerItem[];
  assignGroupTeam: ReturnType<typeof useV1AssignGroupTeam>;
  createFixture: ReturnType<typeof useV1CreateFixture>;
  createBye?: ReturnType<typeof useV1CreateBracketBye>;
  isAutoGenerating: boolean;
  onAutoGenerate: (groupId: string) => void;
  onEditGroup: (group: V1AdminBracketGroup) => void;
  onDeleteGroup: (group: V1AdminBracketGroup) => void;
  onRemoveGroupTeam: (groupTeamId: string, teamName: string) => void;
  /** 방금 이 조를 만들었으면 true — 마운트 직후 한 번 스크롤+포커스한다. */
  autoFocus: boolean;
  showToast: (msg: string, v?: 'success' | 'error') => void;
  managedEntrySlots?: boolean;
  structureEditable?: boolean;
  nameEditable?: boolean;
  onFixtureCreated?: (fixtureId: string) => void;
}

export function BracketGroupCard({
  tournamentId,
  slots = [],
  group,
  allGroups,
  allStandings,
  fixtures,
  confirmedTeamItems,
  assignGroupTeam,
  createFixture,
  createBye,
  isAutoGenerating,
  onAutoGenerate,
  onEditGroup,
  onDeleteGroup,
  onRemoveGroupTeam,
  autoFocus,
  showToast,
  managedEntrySlots = false,
  structureEditable = true,
  nameEditable = structureEditable,
  onFixtureCreated,
}: BracketGroupCardProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const groupFixtures = fixtures.filter((f) => f.groupId === group.id);
  // 준비완료 여부는 마운트 시점 한 번만 계산해서 초기 접힘 기본값으로 쓴다 — 매 렌더마다
  // 다시 계산하면 "방금 4팀 배정 + 대진 생성까지 끝낸" 카드가 사용자 눈앞에서 접혀버린다.
  const [expanded, setExpanded] = useState(() => !isGroupReady(group, groupFixtures, slots));
  const [isBatchAssigning, setIsBatchAssigning] = useState(false);
  const [entryType, setEntryType] = useState<'match' | 'bye'>('match');
  const [byePosition, setByePosition] = useState('1');
  const [editingByeId, setEditingByeId] = useState<string | undefined>();
  const editingBye = group.groupTeams.find((team) => team.id === editingByeId);
  const linkedBye = slots.find((slot) => slot.kind === 'BYE' && slot.groupId === group.id && slot.byeSortOrder === editingBye?.sortOrder);
  const linkedByeFixture = linkedBye && fixtures.find((fixture) => fixture.homeSlotId === linkedBye.id || fixture.awaySlotId === linkedBye.id);
  const [manualFixtureOpen, setManualFixtureOpen] = useState(false);
  const [fixtureRound, setFixtureRound] = useState('');
  const [fixtureNumber, setFixtureNumber] = useState('1');
  const [fixtureHomeRegId, setFixtureHomeRegId] = useState('');
  const [fixtureAwayRegId, setFixtureAwayRegId] = useState('');

  useEffect(() => {
    if (autoFocus) {
      rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    // autoFocus는 부모가 방금 생성된 조에만 한 번 true로 넘긴다 — 마운트 시 1회만 반응
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const assignedIds = groupAssignedTeamIds(group, groupFixtures, slots);
  const teamCount = assignedIds.size;
  const fixtureCount = groupFixtures.length;
  const autoGenerateHintId = useId();
  const ready = isGroupReady(group, groupFixtures, slots);
  const teamLabel = teamCount === 0 ? '배정 대기' : `${teamCount}팀 배정됨`;
  const fixtureLabel = fixtureCount === 0 ? '대진 미생성' : `대진 ${fixtureCount}경기`;

  const finalStageIds = registrationIdsInOppositeFinalStage(allGroups, fixtures, group.id);
  const suggestedTeams = computeQualifyingShortlist(group, allGroups, allStandings).filter(
    (c) => !assignedIds.has(c.id) && !finalStageIds.has(c.id),
  );
  const blockedIds = new Set([...registrationIdsBlockedForGroup(allGroups, group.id), ...finalStageIds]);
  const searchPoolItems = confirmedTeamItems.filter((it) => !assignedIds.has(it.id) && !blockedIds.has(it.id));
  const fixtureTeamItems = confirmedTeamItems.filter((it) => !blockedIds.has(it.id));

  function handleBatchAssign(registrationIds: string[]) {
    if (registrationIds.length === 0) return;
    setIsBatchAssigning(true);
    (async () => {
      try {
        for (const registrationId of registrationIds) {
          await new Promise<void>((resolve, reject) => {
            assignGroupTeam.mutate(
              { groupId: group.id, registrationId },
              { onSuccess: () => resolve(), onError: reject },
            );
          });
        }
        showToast(registrationIds.length === 1 ? '팀을 배정했어요.' : `${registrationIds.length}팀을 배정했어요.`, 'success');
      } catch (err) {
        showToast(extractOperatorErrorMessage(err, '팀 배정에 실패했어요.'), 'error');
      } finally {
        setIsBatchAssigning(false);
      }
    })();
  }

  const isKnockout = group.phase !== 'group';
  const managedKnockout = isKnockout && (slots.some((slot) => slot.groupId === group.id) || groupFixtures.some((fixture) => fixture.homeSlotId || fixture.awaySlotId || (fixture.bracketSources?.length ?? 0) > 0));
  const existingKnockout = isKnockout && (managedKnockout || groupFixtures.some((fixture) =>
    fixture.homeRegistrationId || fixture.awayRegistrationId || fixture.result || (fixture.game && fixture.game.state !== 'SCHEDULED'),
  ));
  const needsMoreTeams = !isKnockout && teamCount < 2;
  const roundSuggestions: string[] = isKnockout
    ? ['64강', '32강', '16강', '12강', '8강', '4강', '결승', '3·4위전', '5·6위전', '순위결정전']
    : ['조별 1라운드', '조별 2라운드', '동점 재경기', '5·6위전', '순위결정전', '조별 3라운드', '조별 4라운드', '조별 5라운드'];

  const byeGroup = allGroups.find((candidate) => candidate.id === group.id && byeRound(candidate.phase)?.label === fixtureRound)
    ?? allGroups.find((candidate) => byeRound(candidate.phase)?.label === fixtureRound);
  function suggestedByePosition(selectedGroup: V1AdminBracketGroup | undefined, savedPosition?: number) {
    const used = new Set(selectedGroup?.groupTeams.filter((team) => team.isBye).map((team) => team.sortOrder + 1));
    if (savedPosition !== undefined) used.add(savedPosition);
    const preferred = selectedGroup?.phase === 'round12' ? [1, 4, 5, 8] : [1, 3, 5, 7];
    return String(preferred.find((position) => position <= (byeRound(selectedGroup?.phase ?? '')?.positions ?? 8) && !used.has(position)) ?? Array.from({ length: byeRound(selectedGroup?.phase ?? '')?.positions ?? 8 }, (_, i) => i + 1).find((position) => !used.has(position)) ?? 1);
  }
  const byeMaxPosition = byeRound(byeGroup?.phase ?? '')?.positions ?? 8;
  const validByePosition = /^\d+$/.test(byePosition) && Number(byePosition) >= 1 && Number(byePosition) <= byeMaxPosition;
  const byePending = createBye?.isPending ?? false;
  const bookedInRound = new Set<string>();
  if (fixtureRound) {
    groupFixtures
      .filter((f) => f.round === fixtureRound)
      .forEach((f) => {
        if (f.homeRegistrationId) bookedInRound.add(f.homeRegistrationId);
        if (f.awayRegistrationId) bookedInRound.add(f.awayRegistrationId);
      });
  }
  const homeBooked = fixtureHomeRegId ? bookedInRound.has(fixtureHomeRegId) : false;
  const awayBooked = fixtureAwayRegId ? bookedInRound.has(fixtureAwayRegId) : false;
  const sameTeam = !!(fixtureHomeRegId && fixtureHomeRegId === fixtureAwayRegId);
  const hasBookingWarn = !sameTeam && (homeBooked || awayBooked);

  function handleCreateFixture(e: React.FormEvent) {
    e.preventDefault();
    if (entryType === 'bye') {
      if (!createBye || !byeGroup || !validByePosition) return;
      createBye.mutate({ groupId: byeGroup.id, ...(editingByeId ? { byeId: editingByeId } : {}), registrationId: fixtureHomeRegId || null, sortOrder: Number(byePosition) - 1 }, {
        onSuccess: () => { setEditingByeId(undefined); setFixtureHomeRegId(''); setByePosition(suggestedByePosition(byeGroup, Number(byePosition))); showToast('부전승을 저장했어요.', 'success'); },
        onError: (err) => showToast(extractOperatorErrorMessage(err, '부전승 저장에 실패했어요.'), 'error'),
      });
      return;
    }
    if (!fixtureRound.trim() || !fixtureNumber) return;
    if (fixtureHomeRegId && fixtureHomeRegId === fixtureAwayRegId) {
      showToast('홈과 원정에 같은 팀을 선택할 수 없어요.', 'error');
      return;
    }
    createFixture.mutate(
      {
        round: fixtureRound.trim(),
        fixtureNumber: parseInt(fixtureNumber, 10),
        groupId: group.id,
        ...(fixtureHomeRegId ? { homeRegistrationId: fixtureHomeRegId } : {}),
        ...(fixtureAwayRegId ? { awayRegistrationId: fixtureAwayRegId } : {}),
      },
      {
        onSuccess: (fixture) => {
          setFixtureRound('');
          setFixtureNumber('1');
          setFixtureHomeRegId('');
          setFixtureAwayRegId('');
          onFixtureCreated?.(fixture.id);
          showToast('경기 일정을 추가했어요.', 'success');
        },
        onError: (err) => showToast(extractOperatorErrorMessage(err, '경기 일정 추가에 실패했어요.'), 'error'),
      },
    );
  }

  const standings = allStandings.filter((s) => s.groupId === group.id);
  const standingColumns: AdminTableColumn<V1AdminBracketStanding>[] = [
    { key: 'position', header: '순위', align: 'center', width: 'w-[56px]', render: (s) => <span className="tabular-nums text-[var(--text-muted)]">{s.position}</span> },
    { key: 'teamName', header: '팀', render: (s) => <span className="font-medium text-[var(--text-strong)]">{s.teamName ?? s.registrationId}</span> },
    { key: 'wins', header: '승', align: 'center', width: 'w-[52px]', render: (s) => <span className="tabular-nums">{s.wins}</span> },
    { key: 'draws', header: '무', align: 'center', width: 'w-[52px]', render: (s) => <span className="tabular-nums">{s.draws}</span> },
    { key: 'losses', header: '패', align: 'center', width: 'w-[52px]', render: (s) => <span className="tabular-nums">{s.losses}</span> },
    { key: 'goalsFor', header: '득점', align: 'center', width: 'w-[60px]', render: (s) => <span className="tabular-nums">{s.goalsFor}</span> },
    { key: 'goalsAgainst', header: '실점', align: 'center', width: 'w-[60px]', render: (s) => <span className="tabular-nums">{s.goalsAgainst}</span> },
    { key: 'points', header: '승점', align: 'right', width: 'w-[64px]', render: (s) => <span className="tabular-nums font-semibold text-[var(--text-strong)]">{s.points}</span> },
  ];
  // 결선 조는 순위를 계산하지 않는다 — 순위만 보면 팀을 배정한 뒤에도 계속 0이라
  // "아직 배정된 팀이 없어요" 가 남았다(alpha 실측: 2팀 배정 후에도 잔존). 이 문장이
  // 말하는 것은 배정이므로 배정을 본다.
  const knockoutEmpty = isKnockout && standings.length === 0 && teamCount === 0;
  const bodyId = `bracket-group-${group.id}-body`;

  return (
    <div ref={rootRef} className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] overflow-visible">
      <div className="flex items-start gap-2 px-5 py-4">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={bodyId}
          className="flex flex-1 min-w-0 items-start gap-2 text-left rounded-lg -m-1 p-1 hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <ChevronRight
            size={18}
            aria-hidden="true"
            className={`shrink-0 mt-0.5 text-[var(--text-muted)] transition-transform ${expanded ? 'rotate-90' : ''}`}
          />
          <span className="flex-1 min-w-0">
            <span className="flex items-center gap-2 flex-wrap">
              <span className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">{group.name}</span>
              {ready && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[length:var(--font-size-caption)] font-semibold bg-[var(--blue500)] text-white shrink-0">
                  <Check size={11} aria-hidden="true" />
                  준비완료
                </span>
              )}
            </span>
            <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)] mt-0.5">
              {teamLabel} · {fixtureLabel}{group.groupTeams.some((team) => team.isBye) && ` · 부전승 ${group.groupTeams.filter((team) => team.isBye).length}자리`}
              {group.advanceCount != null && ` · 상위 ${group.advanceCount}팀 진출`}
              {group.phase === 'group' && group.advanceCount == null && structureEditable && ' · 진출 수 미설정 (조 수정에서 설정)'}
            </span>
          </span>
        </button>
        {nameEditable || structureEditable ? <div className="flex items-center gap-0.5 shrink-0">
          {nameEditable ? <button
            type="button"
            onClick={() => onEditGroup(group)}
            aria-label={`${group.name} 수정`}
            className="inline-flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:text-[var(--blue700)] hover:bg-[var(--blue50)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <Pencil size={14} aria-hidden="true" />
          </button> : null}
          {structureEditable ? <button
            type="button"
            onClick={() => onDeleteGroup(group)}
            aria-label={`${group.name} 삭제`}
            className="inline-flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:text-[var(--red700)] hover:bg-[var(--red50)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button> : null}
        </div> : null}
      </div>

      {expanded && (
        <div id={bodyId} className="px-5 pb-5 pt-1 border-t border-[var(--border)] flex flex-col gap-5">
          {/* ── 배정된 팀 + 순위표 ── */}
          <div className="flex flex-col gap-2">
            {group.groupTeams.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {group.groupTeams.map((gt) => (
                  <span
                    key={gt.id}
                    className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full bg-[var(--surface-soft)] text-[length:var(--font-size-caption)] text-[var(--text-body)]"
                  >
                    {gt.teamName ?? gt.registrationId ?? '팀 미정'}
                    {gt.isBye && <span> · {gt.sortOrder + 1}번 위치 · {byeRound(group.phase)?.label} 부전승 · {byeRound(group.phase)?.nextLabel} 직행</span>}
                    {structureEditable && gt.isBye && createBye && <button type="button" aria-label={`부전승 ${gt.sortOrder + 1}번 자리 수정`}
                      onClick={() => { setEditingByeId(gt.id); setFixtureRound(byeRound(group.phase)?.label ?? ''); setEntryType('bye'); setByePosition(String(gt.sortOrder + 1)); setFixtureHomeRegId(gt.registrationId ?? ''); setFixtureAwayRegId(''); setManualFixtureOpen(true); }}
                      className="inline-flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:text-[var(--blue700)]"><Pencil size={14} aria-hidden="true" /></button>}
                    {structureEditable && !managedEntrySlots && <button
                      type="button"
                      onClick={() => onRemoveGroupTeam(gt.id, gt.teamName ?? (gt.isBye ? '팀 미정 부전승 자리' : '이 팀'))}
                      aria-label={gt.isBye ? `부전승 ${gt.sortOrder + 1}번 자리 삭제` : `${gt.teamName ?? '팀'} 배정 해제`}
                      className="inline-flex items-center justify-center w-[20px] h-[20px] rounded-full text-[var(--text-muted)] hover:text-[var(--red700)] hover:bg-[var(--red50)] transition-colors"
                    >
                      <X size={11} aria-hidden="true" />
                    </button>}
                  </span>
                ))}
              </div>
            )}
            {knockoutEmpty ? (
              <p className="px-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">아직 배정된 팀이 없어요</p>
            ) : standings.length > 0 || (!isKnockout && teamCount > 0) ? (
              <AdminDataTable<V1AdminBracketStanding>
                columns={standingColumns}
                rows={standings}
                keyExtractor={(s) => s.id}
                scrollOnMobile
                empty={
                  group.groupTeams.length > 0 ? (
                    <AdminEmpty title="순위가 아직 없어요" description="배정은 됐지만 순위는 아직 계산 전이에요. '순위 재계산'을 눌러 주세요." />
                  ) : (
                    <AdminEmpty title="팀이 없어요" description="배정된 팀이 없어요." />
                  )
                }
              />
            ) : null}
          </div>

          {/* ── 팀 배정 ── */}
          {!structureEditable ? <p className="tm-text-caption text-[var(--text-muted)]">그림 보기에서 예선 팀을 배정하고, 「팀 채우기」 메뉴의 「결선 진출팀 직접 정하기」에서 결선 진출팀을 정해요.</p> : managedKnockout ? <p className="tm-text-caption text-[var(--text-muted)]">결선 진출 자리는 대진표에서 확인하고 배정해 주세요.</p> : managedEntrySlots ? <p className="tm-text-caption text-[var(--text-muted)]">위의 ‘조별 팀 자리 편집’에서 팀을 선택해 주세요. 연결된 조별 경기들에 함께 반영돼요.</p> : <TeamStagingPicker
            pickerId={`bracket-group-${group.id}-team-search`}
            suggestedTeams={existingKnockout ? [] : suggestedTeams}
            searchPoolItems={searchPoolItems}
            isSubmitting={isBatchAssigning || assignGroupTeam.isPending}
            onBatchAssign={handleBatchAssign}
          />}

          {/* ── 경기 일정 ── */}
          <div className="flex flex-col gap-3 pt-1 border-t border-[var(--border)]">
            {structureEditable ? <div className="flex flex-wrap items-center gap-2 pt-4">
              {!existingKnockout && <AdminButton
                variant="primary"
                size="md"
                onClick={() => onAutoGenerate(group.id)}
                disabled={managedEntrySlots || isAutoGenerating || createFixture.isPending}
                aria-describedby={needsMoreTeams ? autoGenerateHintId : undefined}
                icon={<RefreshCw size={14} aria-hidden="true" />}
              >
                {isAutoGenerating ? '생성 중…' : '대진 자동 생성'}
              </AdminButton>}
              <AdminButton
                variant="ghost"
                size="sm"
                onClick={() => setManualFixtureOpen((v) => !v)}
                aria-expanded={manualFixtureOpen}
              >
                직접 입력 {manualFixtureOpen ? '닫기' : '›'}
              </AdminButton>
            </div> : null}

            {structureEditable && needsMoreTeams && (
              <p id={autoGenerateHintId} className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                조에 팀을 2팀 이상 배정하면 대진을 자동으로 만들 수 있어요.
              </p>
            )}

            {structureEditable && manualFixtureOpen && (
              <form onSubmit={handleCreateFixture} noValidate className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor={`fixture-round-${group.id}`} className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">라운드</label>
                  <input
                    id={`fixture-round-${group.id}`}
                    type="text"
                    list={`fixture-round-suggestions-${group.id}`}
                    maxLength={60}
                    value={fixtureRound}
                    placeholder="예: 조별 1라운드, 동점 재경기"
                    onChange={(e) => { setEditingByeId(undefined); setFixtureRound(e.target.value); }}
                    disabled={createFixture.isPending || byePending}
                    className={inputCls}
                  />
                  <datalist id={`fixture-round-suggestions-${group.id}`}>
                    {roundSuggestions.map((opt) => (
                      <option key={opt} value={opt} />
                    ))}
                  </datalist>
                </div>
                <fieldset className="flex items-center gap-4">
                  <legend className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">등록 유형</legend>
                  {(['match', 'bye'] as const).map((type) => <label key={type} className="inline-flex items-center gap-2 min-h-[44px]">
                    <input type="radio" name={'entry-type-' + group.id} checked={entryType === type}
                      disabled={createFixture.isPending || byePending || (type === 'bye' && (!createBye || !byeGroup))}
                      onChange={() => { setEditingByeId(undefined); setEntryType(type); setFixtureAwayRegId(''); if (type === 'bye') setByePosition(suggestedByePosition(byeGroup)); }} />
                    {type === 'match' ? '일반 경기' : '부전승'}
                  </label>)}
                  {!byeGroup && <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">결선(64강~4강) 조에서 부전승을 넣을 수 있어요.</span>}
                </fieldset>
                {entryType === 'bye' && <div className="flex flex-col gap-1">
                  <label htmlFor={'bye-position-' + group.id}>대진표 위치</label>
                  <input id={'bye-position-' + group.id} type="number" min="1" max={byeMaxPosition} step="1" value={byePosition}
                    onChange={(event) => setByePosition(event.target.value)} disabled={byePending || !!linkedBye} className={inputCls} />
                  {linkedByeFixture && tournamentId ? <ByeSideControl tournamentId={tournamentId} fixture={linkedByeFixture} slots={slots}
                    canWrite={!!createBye} showToast={showToast} onSaved={() => { setManualFixtureOpen(false); setEditingByeId(undefined); }} /> : null}
                  <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">경기와 부전승을 합친 위에서부터의 순서예요. 다음 라운드의 진출 자리가 정해지면 그 자리로 연결돼요.</p>
                </div>}
                {entryType === 'match' && <>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`fixture-number-${group.id}`} className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">번호</label>
                  <input
                    id={`fixture-number-${group.id}`}
                    type="number"
                    inputMode="numeric"
                    min="1"
                    value={fixtureNumber}
                    onChange={(e) => setFixtureNumber(e.target.value)}
                    disabled={createFixture.isPending || byePending}
                    className={inputCls}
                  />
                </div>
                </>}
                <div className="flex flex-col gap-1">
                  <label htmlFor={`fixture-home-${group.id}`} className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">
                    {entryType === 'bye' ? '부전승 팀 (선택 · 미정 가능)' : '홈 팀 (선택)'}
                    {homeBooked && <span className="ml-1 text-[length:var(--font-size-caption)] text-[var(--orange700)]" aria-live="polite">이미 해당 라운드에 배정됨</span>}
                  </label>
                  <EntityPicker
                    id={`fixture-home-${group.id}`}
                    value={confirmedTeamItems.find((it) => it.id === fixtureHomeRegId) ?? null}
                    onChange={(item) => setFixtureHomeRegId(item?.id ?? '')}
                    items={fixtureTeamItems.filter((it) => it.id !== fixtureAwayRegId)}
                    disabled={createFixture.isPending || byePending}
                    clearLabel="미정"
                    placeholder={entryType === 'bye' ? '부전승 팀 검색' : '홈 팀 검색'}
                  />
                </div>
                {entryType === 'match' && <>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`fixture-away-${group.id}`} className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">
                    원정 팀 (선택)
                    {awayBooked && <span className="ml-1 text-[length:var(--font-size-caption)] text-[var(--orange700)]" aria-live="polite">이미 해당 라운드에 배정됨</span>}
                  </label>
                  <EntityPicker
                    id={`fixture-away-${group.id}`}
                    value={confirmedTeamItems.find((it) => it.id === fixtureAwayRegId) ?? null}
                    onChange={(item) => setFixtureAwayRegId(item?.id ?? '')}
                    items={fixtureTeamItems.filter((it) => it.id !== fixtureHomeRegId)}
                    disabled={createFixture.isPending || byePending}
                    clearLabel="미정"
                    placeholder="원정 팀 검색"
                  />
                </div>
                <div className="flex items-center justify-end sm:col-span-2">
                  <AdminButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    icon={<ArrowLeftRight size={14} aria-hidden="true" />}
                    disabled={createFixture.isPending || byePending || (!fixtureHomeRegId && !fixtureAwayRegId)}
                    onClick={() => {
                      const prevHome = fixtureHomeRegId;
                      setFixtureHomeRegId(fixtureAwayRegId);
                      setFixtureAwayRegId(prevHome);
                    }}
                  >
                    홈 ↔ 원정 바꾸기
                  </AdminButton>
                </div>
                </>}
                <div className="flex flex-col gap-1 items-start sm:col-span-2">
                  {entryType === 'match' && (sameTeam || hasBookingWarn) && (
                    <p className="text-[length:var(--font-size-caption)] text-[var(--orange700)]" role="alert">
                      {sameTeam ? '홈과 원정에 같은 팀을 선택할 수 없어요.' : '해당 라운드에 이미 배정된 팀이 있어요. 확인 후 추가해 주세요.'}
                    </p>
                  )}
                  <AdminButton
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={entryType === 'bye' ? !byeGroup || !validByePosition || byePending : !fixtureRound.trim() || !fixtureNumber || sameTeam || createFixture.isPending}
                    className="w-full sm:w-auto"
                    icon={<Plus size={14} aria-hidden="true" />}
                  >
                    {entryType === 'bye' ? (editingByeId ? '부전승 수정 저장' : '부전승 저장') : '경기 일정 추가'}
                  </AdminButton>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
