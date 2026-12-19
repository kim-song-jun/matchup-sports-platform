'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { AdminButton, AdminDialog } from '@/components/admin';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import { useV1AddBracketFixture, useV1SetBracketSources } from '@/hooks/use-v1-bracket-canvas';
import { describeBracketCanvasError } from '@/lib/bracket-canvas-errors';
import { bracketExistingSource, bracketSourceCandidates, bracketSourceSideOptions, isFixtureLinkable, knockoutRoundLabel } from '@/lib/bracket-fixture-tools';
import { bracketGroupLabel } from '@/lib/bracket-track';
import { BRACKET_SOURCE_PHASES } from '@/lib/tournament-bracket-rounds';
import type { V1AdminBracketFixture, V1AdminTournamentBracket, V1TournamentFormat } from '@/types/api';
import { BracketLeagueAddFixtureForm, type LeagueAddSubmit } from './bracket-league-add-fixture-form';

export type BracketFixtureToolsDialogProps = {
  open: boolean;
  mode: 'add' | 'link';
  format: V1TournamentFormat;
  tournamentId: string;
  bracket: V1AdminTournamentBracket;
  onClose: () => void;
  onFixtureCreated?: (fixtureId: string) => void;
  showToast: (message: string, variant?: 'success' | 'error') => void;
};

const SELECT_CLASS = 'tm-input';

export function BracketFixtureToolsDialog({ open, mode, format, tournamentId, bracket, onClose, onFixtureCreated, showToast }: BracketFixtureToolsDialogProps) {
  const idPrefix = useId();
  const createFixture = useV1AddBracketFixture(tournamentId);
  const setSources = useV1SetBracketSources(tournamentId);
  const pending = createFixture.isPending || setSources.isPending;

  const addableGroups = useMemo(
    () => [...bracket.groups].sort((a, b) => a.sortOrder - b.sortOrder),
    [bracket.groups],
  );
  const phaseByGroup = useMemo(() => new Map(bracket.groups.map((group) => [group.id, group.phase])), [bracket.groups]);
  const linkable = useMemo(
    () => bracket.fixtures
      .filter((fixture) => {
        const input = { target: fixture, groups: bracket.groups, fixtures: bracket.fixtures, arbitrary: true };
        const canChooseNewSources = isFixtureLinkable(fixture) && (
          bracketSourceCandidates({ ...input, outcome: 'WINNER' }).length > 0 ||
          bracketSourceCandidates({ ...input, outcome: 'LOSER' }).length > 0
        );
        const hasExistingSource = fixture.bracketSources?.some((source) =>
          bracketExistingSource({ ...input, sourceFixtureId: source.fixtureId }) !== null,
        ) ?? false;
        return canChooseNewSources || hasExistingSource;
      })
      .sort((a, b) => a.fixtureNumber - b.fixtureNumber),
    [bracket.fixtures, bracket.groups],
  );
  const defaultTarget = useMemo(
    () =>
      linkable.find((fixture) => (fixture.bracketSources?.length ?? 0) > 0) ??
      linkable.find((fixture) => BRACKET_SOURCE_PHASES[phaseByGroup.get(fixture.groupId ?? '') ?? ''] !== undefined) ??
      linkable[0],
    [linkable, phaseByGroup],
  );
  const groupName = (fixture: V1AdminBracketFixture) => {
    const group = bracket.groups.find((candidate) => candidate.id === fixture.groupId);
    return group ? bracketGroupLabel(group.bracketTrack, group.name) : fixture.round;
  };
  const fixtureTitle = (fixture: V1AdminBracketFixture) => `${groupName(fixture)} ${fixture.fixtureNumber}번 경기`;

  const [groupId, setGroupId] = useState(addableGroups[0]?.id ?? '');
  const [customGroupRound, setCustomGroupRound] = useState('동점 재경기');
  const [targetId, setTargetId] = useState(defaultTarget?.id ?? '');
  const sourceOf = (fixture: V1AdminBracketFixture | undefined, side: 'HOME' | 'AWAY') => {
    const sourceId = fixture?.bracketSources?.find((source) => source.side === side)?.fixtureId ?? '';
    if (fixture === undefined || sourceId === '') return '';
    const outcome = fixture.bracketSources?.find((source) => source.side === side)?.outcome;
    const input = { target: fixture, groups: bracket.groups, fixtures: bracket.fixtures, outcome, arbitrary: true };
    return bracketSourceCandidates(input).some((candidate) => candidate.id === sourceId)
      ? sourceId
      : bracketExistingSource({ ...input, sourceFixtureId: sourceId })?.id ?? '';
  };
  const outcomeOf = (fixture: V1AdminBracketFixture | undefined, side: 'HOME' | 'AWAY'): 'WINNER' | 'LOSER' => {
    const existing = fixture?.bracketSources?.find((source) => source.side === side)?.outcome;
    if (existing) return existing;
    const phase = fixture ? (phaseByGroup.get(fixture.groupId ?? '') ?? '') : '';
    return phase === 'third_place' ? 'LOSER' : 'WINNER';
  };
  const [homeSource, setHomeSource] = useState(() => sourceOf(defaultTarget, 'HOME'));
  const [awaySource, setAwaySource] = useState(() => sourceOf(defaultTarget, 'AWAY'));
  const [homeOutcome, setHomeOutcome] = useState<'WINNER' | 'LOSER'>(() => outcomeOf(defaultTarget, 'HOME'));
  const [awayOutcome, setAwayOutcome] = useState<'WINNER' | 'LOSER'>(() => outcomeOf(defaultTarget, 'AWAY'));

  const target = linkable.find((fixture) => fixture.id === targetId) ?? null;
  const candidatesFor = (outcome: 'WINNER' | 'LOSER') =>
    target === null ? [] : bracketSourceCandidates({ target, groups: bracket.groups, fixtures: bracket.fixtures, outcome, arbitrary: true });
  const lockedSources = target?.bracketSources?.map((source) => source.fixtureId) ?? [];
  const requestedSources = [homeSource, awaySource].filter((sourceId) => sourceId !== '');
  const hasLockedMatch = target !== null && [target.id, ...lockedSources, ...requestedSources]
    .some((fixtureId) => {
      const fixture = bracket.fixtures.find((candidate) => candidate.id === fixtureId);
      return fixture === undefined || !isFixtureLinkable(fixture);
    });
  const sourceOptions = (side: 'HOME' | 'AWAY') => {
    const currentFixtureId = side === 'HOME' ? homeSource : awaySource;
    const oppositeFixtureId = side === 'HOME' ? awaySource : homeSource;
    const sideOutcome = side === 'HOME' ? homeOutcome : awayOutcome;
    const sideCandidates = candidatesFor(sideOutcome);
    const options = bracketSourceSideOptions({ candidates: sideCandidates, fixtures: bracket.fixtures, currentFixtureId, oppositeFixtureId });
    if (target === null || currentFixtureId === '' || currentFixtureId === oppositeFixtureId) return options;
    const existing = bracketExistingSource({ target, sourceFixtureId: currentFixtureId, groups: bracket.groups, fixtures: bracket.fixtures, arbitrary: true });
    return options.filter((fixture) =>
      sideCandidates.some((candidate) => candidate.id === fixture.id) || (existing !== null && fixture.id === existing.id),
    );
  };
  const duplicateSourceSelected = homeSource !== '' && homeSource === awaySource;

  const selectTarget = (fixtureId: string) => {
    setTargetId(fixtureId);
    const next = linkable.find((fixture) => fixture.id === fixtureId);
    setHomeSource(sourceOf(next, 'HOME'));
    setAwaySource(sourceOf(next, 'AWAY'));
    setHomeOutcome(outcomeOf(next, 'HOME'));
    setAwayOutcome(outcomeOf(next, 'AWAY'));
  };

  const group = addableGroups.find((candidate) => candidate.id === groupId) ?? null;
  const isGroupPhaseSelected = group?.phase === 'group';
  const addDisabled = group === null || pending || (isGroupPhaseSelected && !customGroupRound.trim());
  const linkDisabled = target === null || pending || hasLockedMatch;

  const submitting = useRef(false);

  const createFixtureAt = (target: { groupId: string; round: string; toastLabel: string }) => {
    if (submitting.current) return;
    submitting.current = true;
    createFixture.mutate(
      { groupId: target.groupId, round: target.round },
      {
        onSuccess: (fixture) => {
          onFixtureCreated?.(fixture.id);
          showToast(`${target.toastLabel} 경기를 추가했어요. 칸을 눌러 팀을 넣어 주세요.`, 'success');
          onClose();
        },
        onError: (error) => showToast(describeBracketCanvasError(error, '경기를 추가하지 못했어요.'), 'error'),
        onSettled: () => {
          submitting.current = false;
        },
      },
    );
  };

  const handleAdd = () => {
    if (group === null) return;
    if (group.phase === 'group') {
      const round = customGroupRound.trim();
      if (!round) return;
      createFixtureAt({ groupId: group.id, round, toastLabel: `${group.name} ${round}` });
      return;
    }
    const round = knockoutRoundLabel(group.phase) ?? group.name;
    createFixtureAt({ groupId: group.id, round, toastLabel: round });
  };

  const handleAddLeague = (input: LeagueAddSubmit) =>
    createFixtureAt({
      groupId: input.groupId,
      round: input.round,
      toastLabel: `${input.roundName} ${input.groupName}`,
    });

  const handleLink = () => {
    if (target === null) return;
    setSources.mutate(
      {
        fixtureId: target.id,
        homeSourceFixtureId: homeSource === '' ? null : homeSource,
        awaySourceFixtureId: awaySource === '' ? null : awaySource,
        ...(homeSource !== '' ? { homeSourceOutcome: homeOutcome } : {}),
        ...(awaySource !== '' ? { awaySourceOutcome: awayOutcome } : {}),
      },
      {
        onSuccess: () => {
          showToast('진출 연결을 저장했어요.', 'success');
          onClose();
        },
        onError: (error) => showToast(describeBracketCanvasError(error, '진출 연결을 저장하지 못했어요.'), 'error'),
      },
    );
  };

  return (
    <AdminDialog
      open={open}
      title={mode === 'add' ? '경기 추가' : '진출 경기 연결'}
      size="sm"
      className="max-w-[440px]"
      bodyClassName="p-0"
      pending={pending}
      closeLabel="모달 닫기"
      onClose={onClose}
    >
      {mode === 'add' ? (
        format === 'league' ? (
          <BracketLeagueAddFixtureForm bracket={bracket} pending={createFixture.isPending} onSubmit={handleAddLeague} />
        ) : (
          <div className="flex flex-col gap-4 px-5 py-5">
            {addableGroups.length === 0 ? (
              <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
                경기를 추가할 수 있는 단계가 없어요. 템플릿으로 대진을 먼저 만들어 주세요.
              </p>
            ) : (
              <>
                <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
                  고른 단계에 대진 미정 경기를 하나 만들어요. 팀은 만든 뒤 칸에서 넣어요.
                </p>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${idPrefix}-group`} className="tm-text-label font-semibold" style={{ color: 'var(--text-strong)' }}>추가할 단계</label>
                  <select id={`${idPrefix}-group`} className={SELECT_CLASS} style={{ minHeight: 44 }} value={groupId} onChange={(event) => setGroupId(event.target.value)}>
                    {addableGroups.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
                    ))}
                  </select>
                </div>
                {isGroupPhaseSelected ? (
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`${idPrefix}-group-round`} className="tm-text-label font-semibold" style={{ color: 'var(--text-strong)' }}>조별 라운드 이름</label>
                    <input
                      id={`${idPrefix}-group-round`}
                      type="text"
                      list={`${idPrefix}-group-round-list`}
                      maxLength={60}
                      className={SELECT_CLASS}
                      style={{ minHeight: 44 }}
                      value={customGroupRound}
                      placeholder="예: 동점 재경기, 조별 1라운드"
                      onChange={(event) => setCustomGroupRound(event.target.value)}
                    />
                    <datalist id={`${idPrefix}-group-round-list`}>
                      <option value="동점 재경기" />
                      <option value="조별 1라운드" />
                      <option value="조별 2라운드" />
                      <option value="순위결정전" />
                      <option value="추가 경기" />
                    </datalist>
                  </div>
                ) : null}
              </>
            )}
            <AdminButton variant="primary" size="md" disabled={addDisabled} onClick={handleAdd}>
              {createFixture.isPending ? '추가 중…' : '경기 추가'}
            </AdminButton>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-4 px-5 py-5">
          {linkable.length === 0 ? (
            <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>이전 단계 경기를 이어 줄 수 있는 경기가 없어요.</p>
          ) : (
            <>
              {hasLockedMatch && (
                <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
                  시작된 경기가 있어 연결을 저장할 수 없어요. 기존 연결은 확인용으로 표시돼요.
                </p>
              )}
              <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
                미정 자리에 이전 경기 승자 또는 패자를 이어요. 결과가 확정되면 팀이 저절로 들어가요.
              </p>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${idPrefix}-target`} className="tm-text-label font-semibold" style={{ color: 'var(--text-strong)' }}>연결할 경기</label>
                <select id={`${idPrefix}-target`} className={SELECT_CLASS} style={{ minHeight: 44 }} value={targetId} onChange={(event) => selectTarget(event.target.value)}>
                  {linkable.map((fixture) => (
                    <option key={fixture.id} value={fixture.id}>{fixtureTitle(fixture)}</option>
                  ))}
                </select>
              </div>
              {(['HOME', 'AWAY'] as const).map((side) => {
                const current = side === 'HOME' ? homeSource : awaySource;
                const sideOutcome = side === 'HOME' ? homeOutcome : awayOutcome;
                const sideCandidates = candidatesFor(sideOutcome);
                const options = sourceOptions(side);
                const isPreserved = (fixture: V1AdminBracketFixture) => !sideCandidates.some((candidate) => candidate.id === fixture.id);
                const sideOutcomeLabel = sideOutcome === 'LOSER' ? '패자' : '승자';
                return (
                  <div key={side} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={`${idPrefix}-${side}`} className="tm-text-label font-semibold" style={{ color: 'var(--text-strong)' }}>
                        {side === 'HOME' ? '홈 자리' : '원정 자리'}
                      </label>
                      <SegmentedTabs
                        ariaLabel={side === 'HOME' ? '홈 자리 진출 결과' : '원정 자리 진출 결과'}
                        role="radiogroup"
                        size="sm"
                        items={[
                          { id: 'WINNER', label: '승자', disabled: pending },
                          { id: 'LOSER', label: '패자', disabled: pending },
                        ]}
                        activeId={sideOutcome}
                        onSelect={(next) => {
                          const nextOutcome = next as 'WINNER' | 'LOSER';
                          if (side === 'HOME') setHomeOutcome(nextOutcome);
                          else setAwayOutcome(nextOutcome);
                        }}
                      />
                    </div>
                    <select
                      id={`${idPrefix}-${side}`}
                      className={SELECT_CLASS}
                      style={{ minHeight: 44 }}
                      value={options.some((fixture) => fixture.id === current) ? current : ''}
                      onChange={(event) => (side === 'HOME' ? setHomeSource(event.target.value) : setAwaySource(event.target.value))}
                    >
                      <option value="">연결 없음 · 직접 배정</option>
                      {options.map((fixture) => (
                        <option key={fixture.id} value={fixture.id} disabled={isPreserved(fixture)}>
                          {`${fixtureTitle(fixture)} ${sideOutcomeLabel}${isPreserved(fixture) ? ' · 현재 연결' : ''}`}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </>
          )}
          <AdminButton variant="primary" size="md" disabled={linkDisabled || duplicateSourceSelected} onClick={handleLink}>
            {setSources.isPending ? '저장 중…' : '연결 저장'}
          </AdminButton>
        </div>
      )}
    </AdminDialog>
  );
}
