'use client';
import { useRef, useState } from 'react';
import { AdminButton } from '@/components/admin';
import { AlertBanner, SectionTitle } from '@/components/v1-ui/primitives';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { initialStagePlan, rankedLeagueStagePlan, stagePlanCounts, stagePlanError } from '@/lib/stage-plan';
import { randomUuid } from '@/lib/uuid';
import type { StagePlan, StagePool, StageSource } from '@/types/stage-plan';
import { StagePlanVisualFlow } from './stage-plan-visual-flow';
import { StageSourceEditor } from './stage-source-editor';
import { SixTeamOrderEditor } from '@/components/admin/tournaments/six-team-order-editor';
import { DEFAULT_SIX_TEAM_DIRECT_FINAL_ORDER } from '@/lib/tournament-tie-break';
import { ChevronDown } from 'lucide-react';
export const stageControl = 'tm-input min-h-11 min-w-0 w-full';

function groupToKnockoutStagePlan(teamCount: number): StagePlan {
  const safeTeams = Math.max(4, Math.min(48, teamCount));
  const poolCount = safeTeams >= 12 ? 4 : 2;
  const baseSize = Math.floor(safeTeams / poolCount);
  const rem = safeTeams % poolCount;
  const prelimPools: StagePool[] = Array.from({ length: poolCount }, (_, i) => ({
    key: `pre-${i}`,
    name: `${String.fromCharCode(65 + i)}조`,
    format: 'league',
    capacity: baseSize + (i < rem ? 1 : 0),
    legs: 1,
    sources: [],
  }));
  const koCapacity = poolCount === 4 ? 8 : 4;
  const ranksNeeded = koCapacity / poolCount;
  const koSources = Array.from({ length: ranksNeeded }, (_, rankIndex) =>
    prelimPools.map((pool) => ({ poolKey: pool.key, rank: rankIndex + 1 })),
  ).flat();
  return {
    version: 1,
    autoAdvance: true,
    stages: [
      { key: 'preliminary', name: '예선', pools: prelimPools },
      {
        key: 'finals',
        name: '결선',
        pools: [
          {
            key: 'final-ko',
            name: koCapacity === 8 ? '8강 토너먼트' : '4강 토너먼트',
            format: 'knockout',
            capacity: koCapacity,
            legs: 1,
            thirdPlace: true,
            overallRankStart: 1,
            sources: koSources,
          },
        ],
      },
    ],
  };
}

function topBottomKnockoutStagePlan(teamCount: number): StagePlan {
  const safeTeams = Math.max(4, Math.min(48, teamCount));
  const poolCount = safeTeams >= 24 ? 8 : safeTeams >= 12 ? 4 : 2;
  const baseSize = Math.floor(safeTeams / poolCount);
  const rem = safeTeams % poolCount;
  const prelimPools: StagePool[] = Array.from({ length: poolCount }, (_, i) => ({
    key: `pre-${i}`,
    name: `${String.fromCharCode(65 + i)}조`,
    format: 'league',
    capacity: baseSize + (i < rem ? 1 : 0),
    legs: 1,
    sources: [],
  }));
  const upperCap = poolCount >= 4 ? poolCount * 2 : safeTeams >= 8 ? 4 : 2;
  const lowerCap = Math.max(2, safeTeams - upperCap);
  const upperRanks = upperCap / poolCount;
  const upperSources: StageSource[] =
    poolCount === 2 && upperCap === 4
      ? [
          { poolKey: prelimPools[0].key, rank: 1 },
          { poolKey: prelimPools[1].key, rank: 2 },
          { poolKey: prelimPools[1].key, rank: 1 },
          { poolKey: prelimPools[0].key, rank: 2 },
        ]
      : Array.from({ length: upperRanks }, (_, rankIdx) =>
          prelimPools.map((pool) => ({ poolKey: pool.key, rank: rankIdx + 1 })),
        ).flat();
  const lowerSources: StageSource[] =
    poolCount === 2 && lowerCap === 4
      ? [
          { poolKey: prelimPools[0].key, rank: 3 },
          { poolKey: prelimPools[1].key, rank: 4 },
          { poolKey: prelimPools[1].key, rank: 3 },
          { poolKey: prelimPools[0].key, rank: 4 },
        ]
      : prelimPools
          .flatMap((pool) =>
            Array.from({ length: Math.max(0, pool.capacity - upperRanks) }, (_, idx) => ({
              poolKey: pool.key,
              rank: upperRanks + idx + 1,
            })),
          )
          .slice(0, lowerCap);
  return {
    version: 1,
    autoAdvance: true,
    stages: [
      { key: 'preliminary', name: '예선', pools: prelimPools },
      {
        key: 'finals',
        name: '결선',
        pools: [
          {
            key: 'upper-ko',
            name: '상위 토너먼트',
            format: 'knockout',
            capacity: upperCap,
            legs: 1,
            thirdPlace: upperCap >= 4,
            overallRankStart: 1,
            sources: upperSources,
          },
          {
            key: 'lower-ko',
            name: '하위 토너먼트',
            format: 'knockout',
            capacity: lowerCap,
            legs: 1,
            thirdPlace: lowerCap >= 4,
            overallRankStart: upperCap + 1,
            sources: lowerSources,
          },
        ],
      },
    ],
  };
}

function sixKnockoutSplitLeagueStagePlan(): StagePlan {
  return {
    version: 1,
    autoAdvance: true,
    stages: [
      {
        key: 'round1',
        name: '1라운드',
        pools: [
          {
            key: 'six-ko',
            name: '6강 단판',
            format: 'knockout',
            capacity: 6,
            legs: 1,
            knockoutStopAt: 3,
            sources: [],
          },
        ],
      },
      {
        key: 'finals',
        name: '결선 리그',
        pools: [
          {
            key: 'winners-league',
            name: '승자 3팀 결선 리그',
            format: 'league',
            capacity: 3,
            legs: 1,
            overallRankStart: 1,
            sources: [1, 2, 3].map((rank) => ({ poolKey: 'six-ko', rank })),
          },
          {
            key: 'losers-league',
            name: '패자 3팀 순위 리그',
            format: 'league',
            capacity: 3,
            legs: 1,
            overallRankStart: 4,
            sources: [4, 5, 6].map((rank) => ({ poolKey: 'six-ko', rank })),
          },
        ],
      },
    ],
  };
}

function quarterKnockoutConsolationStagePlan(): StagePlan {
  return {
    version: 1,
    autoAdvance: true,
    stages: [
      {
        key: 'main-ko',
        name: '본선 토너먼트',
        pools: [
          {
            key: 'qf-8',
            name: '8강 토너먼트',
            format: 'knockout',
            capacity: 8,
            legs: 1,
            thirdPlace: true,
            sources: [],
          },
        ],
      },
      {
        key: 'consolation',
        name: '순위 결정전',
        pools: [
          {
            key: 'rank-5-8',
            name: '5~8위 순위결정 리그',
            format: 'league',
            capacity: 4,
            legs: 1,
            overallRankStart: 5,
            sources: [5, 6, 7, 8].map((rank) => ({ poolKey: 'qf-8', rank })),
          },
        ],
      },
    ],
  };
}

function preliminaryWithDirectEntryStagePlan(teamCount: number): StagePlan {
  const large = teamCount >= 12;
  const qualCapacity = large ? 8 : 4;
  const qualStopAt = large ? 4 : 2;
  const mainCapacity = large ? 8 : 4;
  const mainSources: StageSource[] = [
    ...Array.from({ length: qualStopAt }, (_, idx) => ({ poolKey: 'qual-ko', rank: idx + 1 })),
    ...Array.from({ length: mainCapacity - qualStopAt }, () => ({ poolKey: '', rank: 1, directEntry: true })),
  ];
  return {
    version: 1,
    autoAdvance: true,
    stages: [
      {
        key: 'qualifying',
        name: '예선 토너먼트',
        pools: [
          {
            key: 'qual-ko',
            name: `${qualCapacity}강 예선`,
            format: 'knockout',
            capacity: qualCapacity,
            legs: 1,
            knockoutStopAt: qualStopAt,
            sources: [],
          },
        ],
      },
      {
        key: 'main',
        name: '시드 합류 본선',
        pools: [
          {
            key: 'main-ko',
            name: `본선 ${mainCapacity}강 토너먼트`,
            format: 'knockout',
            capacity: mainCapacity,
            legs: 1,
            thirdPlace: true,
            overallRankStart: 1,
            sources: mainSources,
          },
        ],
      },
    ],
  };
}

function knockoutStopAtOptions(capacity: number): number[] {
  const set = new Set<number>();
  for (const n of [2, 4, 8, 16, 32, 64]) {
    if (n < capacity) set.add(n);
  }
  if (capacity >= 4 && capacity % 2 === 0) set.add(capacity / 2);
  return [...set].sort((a, b) => a - b);
}

export function StagePlanEditor({ value, onChange, disabled = false }: { value: StagePlan; onChange: (plan: StagePlan) => void; disabled?: boolean }) {
  const { confirm, ConfirmModal } = useConfirm();
  const [focusedPoolKey, setFocusedPoolKey] = useState<string | undefined>(value.stages[0]?.pools[0]?.key);
  const poolRefs = useRef(new Map<string, HTMLDetailsElement>());
  const counts = stagePlanCounts(value), error = stagePlanError(value);
  const edit = (si: number, pi: number, patch: Partial<StagePool>) => onChange({ ...value, stages: value.stages.map((s, i) => i !== si ? s : { ...s, pools: s.pools.map((p, j) => j !== pi ? p : { ...p, ...patch }) }) });
  const makePool = (name: string, index: number): StagePool => ({ key: randomUuid(), name, format: 'league', capacity: 2, legs: 1, sources: index === 0 ? [] : [{ poolKey: '', rank: 1 }, { poolKey: '', rank: 1 }] });
  const focusPool = (_stageKey: string, poolKey: string) => {
    setFocusedPoolKey(poolKey);
    const el = poolRefs.current.get(poolKey);
    if (el) {
      el.open = true;
      el.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  };
  const togglePoolFormat = (si: number, pi: number) => {
    const pool = value.stages[si]?.pools[pi];
    if (!pool) return;
    edit(si, pi, {
      format: pool.format === 'league' ? 'knockout' : 'league',
      legs: 1,
      thirdPlace: false,
      knockoutStopAt: undefined,
      sixTeamFinalBye: false,
      sixTeamDirectFinalOrder: undefined,
      seeding: 'fixed',
    });
  };
  const addPoolAtStage = (si: number) => {
    onChange({
      ...value,
      stages: value.stages.map((s, i) =>
        i === si ? { ...s, pools: [...s.pools, makePool(`편성 ${s.pools.length + 1}`, si)] } : s,
      ),
    });
  };
  const autoConnectSources = (si: number, pi: number, pool: StagePool) => {
    const prevPools = value.stages[si - 1]?.pools ?? [];
    const earlierPools = value.stages.slice(0, si).flatMap((stage) => stage.pools);
    const usedBySiblings = new Set(
      (value.stages[si]?.pools ?? [])
        .filter((_, idx) => idx !== pi)
        .flatMap((sibling) =>
          sibling.sources
            .filter((src) => !src.directEntry && Boolean(src.poolKey))
            .map((src) => `${src.poolKey}:${src.rank}`),
        ),
    );
    const isConsolationTarget =
      (pool.overallRankStart !== undefined && pool.overallRankStart > 1) ||
      /패자|탈락|하위|순위/.test(pool.name);
    const availableRanksForOrigin = (origin: StagePool): number[] => {
      if (origin.format === 'league') {
        return Array.from({ length: origin.capacity }, (_, i) => i + 1);
      }
      if (origin.knockoutStopAt !== undefined) {
        const winners = Array.from({ length: origin.knockoutStopAt }, (_, i) => i + 1);
        const losers = Array.from(
          { length: Math.max(0, origin.capacity - origin.knockoutStopAt) },
          (_, i) => origin.knockoutStopAt! + i + 1,
        );
        return isConsolationTarget ? [...losers, ...winners] : [...winners, ...losers];
      }
      const decidedTop = origin.thirdPlace ? Math.min(4, origin.capacity) : Math.min(2, origin.capacity);
      const topRanks = Array.from({ length: decidedTop }, (_, i) => i + 1);
      const eliminatedRanks = Array.from(
        { length: Math.max(0, origin.capacity - decidedTop) },
        (_, i) => decidedTop + i + 1,
      );
      if (pool.overallRankStart !== undefined && pool.overallRankStart > decidedTop && pool.overallRankStart <= origin.capacity) {
        const fromOverall = Array.from(
          { length: origin.capacity - pool.overallRankStart + 1 },
          (_, i) => pool.overallRankStart! + i,
        );
        const beforeOverall = Array.from({ length: pool.overallRankStart - 1 }, (_, i) => i + 1);
        return [...fromOverall, ...beforeOverall];
      }
      return isConsolationTarget ? [...eliminatedRanks, ...topRanks] : [...topRanks, ...eliminatedRanks];
    };
    const ordered: { poolKey: string; rank: number }[] = [];
    const collectPools = (poolList: StagePool[]) => {
      const queues = poolList.map((origin) => ({
        origin,
        ranks: availableRanksForOrigin(origin),
      }));
      const maxLen = queues.reduce((max, item) => Math.max(max, item.ranks.length), 0);
      for (let idx = 0; idx < maxLen; idx++) {
        for (const { origin, ranks } of queues) {
          const rank = ranks[idx];
          if (rank === undefined) continue;
          const id = `${origin.key}:${rank}`;
          if (usedBySiblings.has(id)) continue;
          if (!ordered.some((item) => item.poolKey === origin.key && item.rank === rank)) {
            ordered.push({ poolKey: origin.key, rank });
          }
        }
      }
    };
    collectPools(prevPools);
    if (ordered.length < pool.capacity) collectPools(earlierPools);
    let cursor = 0;
    const sources: StageSource[] = Array.from({ length: pool.capacity }, (_, idx) => {
      const existing = pool.sources[idx];
      if (existing?.directEntry) return existing;
      return ordered[cursor++] ?? { poolKey: '', rank: 1 };
    });
    edit(si, pi, { sources });
  };
  const addStage = () => {
    onChange({
      ...value,
      stages: [...value.stages, { key: randomUuid(), name: `${value.stages.length + 1}단계`, pools: [makePool('본선 편성', value.stages.length)] }],
    });
  };
  async function applyPreset(next: StagePlan) {
    if (await confirm({ title: '대회 구성을 바꿀까요?', message: '현재 단계와 편성을 선택한 템플릿으로 바꿔요.', confirmLabel: '구성 바꾸기' })) onChange(next);
  }
  return <section className="space-y-5" aria-label="단계형 대회 구성">
    <SectionTitle title="단계와 편성" />
    <p className="tm-text-label text-[var(--text-muted)]">한 단계만 만들어도 돼요. 단계마다 여러 풀리그·토너먼트를 두고, 다음 단계의 진출 출처와 시드 직행을 연결해요. 승점은 편성마다 새로 시작해요.</p>
    <fieldset disabled={disabled} className="space-y-5 min-w-0">
      <label className="flex min-h-11 items-center gap-2 tm-text-label"><input type="checkbox" checked={value.autoAdvance === true} onChange={e => onChange({ ...value, autoAdvance: e.target.checked })} />공식 순위가 확정되면 다음 단계 참가팀 자동 확정 · 동률은 운영자가 결정</label>
      <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-3" role="group" aria-label="원클릭 시나리오 프리셋">
        <p className="text-[length:var(--font-size-caption)] font-bold text-[var(--text-strong)]">원클릭 시나리오 프리셋</p>
        <div className="flex flex-wrap gap-2">
          <AdminButton type="button" variant="secondary" size="sm" onClick={() => void applyPreset(topBottomKnockoutStagePlan(counts.teams))}>조별리그 → 상위·하위 토너먼트</AdminButton>
          <AdminButton type="button" variant="secondary" size="sm" onClick={() => void applyPreset(sixKnockoutSplitLeagueStagePlan())}>6강 단판 → 승자 3팀 결선 리그 + 패자 3팀 순위 리그</AdminButton>
          <AdminButton type="button" variant="secondary" size="sm" onClick={() => void applyPreset(quarterKnockoutConsolationStagePlan())}>8강 토너먼트 → 탈락 4팀 5~8위 순위결정 리그</AdminButton>
          <AdminButton type="button" variant="secondary" size="sm" onClick={() => void applyPreset(preliminaryWithDirectEntryStagePlan(counts.teams))}>예선 토너먼트 + 시드 직행 합류 본선</AdminButton>
          <AdminButton type="button" variant="subtle" size="sm" onClick={() => void applyPreset(initialStagePlan())}>단일 리그로 시작</AdminButton>
          <AdminButton type="button" variant="subtle" size="sm" onClick={() => void applyPreset(groupToKnockoutStagePlan(counts.teams))}>조별리그 → 결선 토너먼트</AdminButton>
          <AdminButton type="button" variant="subtle" size="sm" onClick={() => void applyPreset(rankedLeagueStagePlan())}>20팀 순위별 리그 템플릿</AdminButton>
        </div>
      </div>
      <StagePlanVisualFlow
        plan={value}
        mode="edit"
        selectedPoolKey={focusedPoolKey}
        disabled={disabled}
        onSelectPool={focusPool}
        onTogglePoolFormat={togglePoolFormat}
        onAddPool={addPoolAtStage}
        onAddStage={addStage}
      />
      {value.stages.map((stage, si) => <section key={stage.key} className="min-w-0 space-y-4 border-t border-[var(--border)] pt-4">
        <label className="block tm-text-label">{si + 1}단계 이름<input className={stageControl} maxLength={60} value={stage.name} onChange={e => onChange({ ...value, stages: value.stages.map((s, i) => i === si ? { ...s, name: e.target.value } : s) })} /></label>
        {stage.pools.map((pool, pi) => {
          const stopOptions = pool.format === 'knockout' ? knockoutStopAtOptions(pool.capacity) : [];
          if (pool.knockoutStopAt !== undefined && pool.knockoutStopAt < pool.capacity && !stopOptions.includes(pool.knockoutStopAt)) {
            stopOptions.push(pool.knockoutStopAt);
            stopOptions.sort((a, b) => a - b);
          }
          const rankedCount = pool.format === 'league'
            ? pool.capacity
            : pool.knockoutStopAt !== undefined
              ? pool.knockoutStopAt
              : pool.thirdPlace
                ? 4
                : 2;
          return <details
            key={pool.key}
            ref={(node) => {
              if (node) poolRefs.current.set(pool.key, node);
              else poolRefs.current.delete(pool.key);
            }}
            open={stage.pools.length === 1}
            className="group min-w-0 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4"
          >
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 tm-text-label"><span>{pool.name} · {pool.capacity}팀 · {pool.format === 'league' ? '풀리그' : '토너먼트'}{pool.knockoutStopAt !== undefined ? ` (상위 ${pool.knockoutStopAt}팀 진출)` : ''}</span><ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
            <div className="grid gap-3 sm:grid-cols-2"><label className="tm-text-label">편성 이름<input className={stageControl} maxLength={60} value={pool.name} onChange={e => edit(si, pi, { name: e.target.value })} /></label>
            <label className="tm-text-label">경기 방식<select className={stageControl} value={pool.format} onChange={e => edit(si, pi, { format: e.target.value as StagePool['format'], legs: 1, thirdPlace: false, knockoutStopAt: undefined, sixTeamFinalBye: false, sixTeamDirectFinalOrder: undefined, seeding: 'fixed' })}><option value="league">풀리그</option><option value="knockout">토너먼트</option></select></label>
            <label className="tm-text-label">참가 자리 수<input className={stageControl} type="number" min={2} max={128} value={pool.capacity} onChange={e => { const capacity = Number(e.target.value); edit(si, pi, { capacity, ...(pool.knockoutStopAt !== undefined && pool.knockoutStopAt >= capacity ? { knockoutStopAt: undefined } : {}), ...(capacity !== 6 ? { sixTeamFinalBye: false, sixTeamDirectFinalOrder: undefined } : {}), ...(capacity !== 12 ? { seeding: 'fixed' } : {}), ...(capacity < 4 ? { thirdPlace: false } : {}), sources: si === 0 ? [] : Array.from({ length: Math.min(128, Math.max(0, capacity)) }, (_, i) => pool.sources[i] ?? { poolKey: '', rank: 1 }) }); }} /></label>
            {pool.format === 'league' && <label className="tm-text-label">회전 수<select className={stageControl} value={pool.legs} onChange={e => edit(si, pi, { legs: Number(e.target.value) as 1 | 2 })}><option value={1}>1회전 · 상대마다 한 경기</option><option value={2}>2회전 · 상대마다 두 경기</option></select></label>}</div>
            {pool.format === 'knockout' && (
              <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-3">
                <label className="block tm-text-label">
                  중도 종료 (상위 N팀만 다음 단계 진출)
                  <select
                    className={stageControl}
                    value={pool.knockoutStopAt ?? ''}
                    onChange={e => {
                      const nextStop = e.target.value === '' ? undefined : Number(e.target.value);
                      edit(si, pi, {
                        knockoutStopAt: nextStop,
                        ...(nextStop !== undefined ? { thirdPlace: false, sixTeamFinalBye: false, sixTeamDirectFinalOrder: undefined } : {}),
                      });
                    }}
                  >
                    <option value="">끝까지 진행 (결승·우승까지)</option>
                    {stopOptions.map(n => (
                      <option key={n} value={n}>
                        상위 {n}팀 진출 ({pool.capacity - n}경기만 진행)
                      </option>
                    ))}
                  </select>
                </label>
                <p className="tm-text-caption text-[var(--text-muted)]">
                  {pool.knockoutStopAt !== undefined
                    ? `${pool.capacity}팀 중 ${pool.capacity - pool.knockoutStopAt}경기만 치러 승자 ${pool.knockoutStopAt}팀(1~${pool.knockoutStopAt}위)·패자 ${pool.capacity - pool.knockoutStopAt}팀(${pool.knockoutStopAt + 1}~${pool.capacity}위)을 다음 단계에 연결해요.`
                    : '예: 6팀 중 3경기만 치러 승자 3팀·패자 3팀을 다음 단계 리그에 연결할 때 선택해요.'}
                </p>
              </div>
            )}
            {pool.format === 'knockout' && <label className="flex min-h-11 items-center gap-2 tm-text-label"><input type="checkbox" checked={pool.thirdPlace === true} disabled={pool.capacity < 4 || pool.sixTeamFinalBye || pool.knockoutStopAt !== undefined} onChange={e => edit(si, pi, { thirdPlace: e.target.checked })} />3·4위전 진행</label>}
            {pool.format === 'knockout' && pool.capacity === 6 && <label className="flex min-h-11 items-center gap-2 tm-text-label"><input type="checkbox" checked={pool.sixTeamFinalBye === true} disabled={pool.knockoutStopAt !== undefined} onChange={e => edit(si, pi, { sixTeamFinalBye: e.target.checked, thirdPlace: false, sixTeamDirectFinalOrder: undefined })} />6강 결승 직행 · 첫 경기 승자 3팀 중 성적 비교 · 동률은 운영자 결정</label>}
            {pool.sixTeamFinalBye && <SixTeamOrderEditor order={pool.sixTeamDirectFinalOrder ?? [...DEFAULT_SIX_TEAM_DIRECT_FINAL_ORDER]} onChange={order => edit(si, pi, { sixTeamDirectFinalOrder: order })} />}
            {si === value.stages.length - 1 && <label className="block tm-text-label">전체 순위 시작 번호 · 비우면 편성 순위만 표시<input className={stageControl} type="number" min={1} max={counts.teams} value={pool.overallRankStart ?? ''} onChange={e => edit(si, pi, { overallRankStart: e.target.value === '' ? undefined : Number(e.target.value) })} /><span className="tm-text-caption">이 편성의 1위부터 {rankedCount}개 순위를 전체 순위 구간에 연결해요.</span></label>}
            {si > 0 && (
              <fieldset className="space-y-3">
                <legend className="tm-text-label">진출 출처 · 시드 순서</legend>
                <div>
                  <AdminButton type="button" variant="secondary" size="sm" onClick={() => autoConnectSources(si, pi, pool)}>
                    이전 단계 순위로 자동 연결
                  </AdminButton>
                </div>
                {pool.sources.map((source, index) => (
                  <StageSourceEditor
                    key={index}
                    source={source}
                    index={index}
                    origins={value.stages.slice(0, si).flatMap(stage => stage.pools.map(pool => ({ ...pool, name: `${stage.name} · ${pool.name}` })))}
                    onChange={next => edit(si, pi, { sources: pool.sources.map((old, i) => i === index ? next : old) })}
                  />
                ))}
              </fieldset>
            )}
            {si > 0 && pool.format === 'knockout' && pool.capacity === 12 && <label className="flex min-h-11 items-center gap-2 tm-text-label"><input type="checkbox" checked={pool.seeding === 'cross_group_top_three'} onChange={event => edit(si, pi, { seeding: event.target.checked ? 'cross_group_top_three' : 'fixed' })} />4개 조 1~3위 교차 시드 · 조 1위 부전승 · 같은 조 재대결 회피</label>}
            <AdminButton type="button" variant="secondary" disabled={stage.pools.length === 1} onClick={() => onChange({ ...value, stages: value.stages.map((s, i) => i === si ? { ...s, pools: s.pools.filter(p => p.key !== pool.key) } : s) })}>편성 삭제</AdminButton>
          </details>;
        })}
        <div className="flex flex-wrap gap-2"><AdminButton type="button" variant="secondary" disabled={stage.pools.length >= 16} onClick={() => onChange({ ...value, stages: value.stages.map((s, i) => i === si ? { ...s, pools: [...s.pools, makePool(`편성 ${s.pools.length + 1}`, si)] } : s) })}>편성 추가</AdminButton>
        <AdminButton type="button" variant="secondary" disabled={value.stages.length === 1} onClick={() => onChange({ ...value, stages: value.stages.filter(s => s.key !== stage.key) })}>단계 삭제</AdminButton></div>
      </section>)}
      <AdminButton type="button" variant="secondary" disabled={value.stages.length >= 8} onClick={() => onChange({ ...value, stages: [...value.stages, { key: randomUuid(), name: `${value.stages.length + 1}단계`, pools: [makePool('본선 편성', value.stages.length)] }] })}>다음 단계 추가</AdminButton>
    </fieldset>
    <p className="tm-text-body font-semibold" role="status">모집 {counts.teams}팀 · {value.stages.length}단계 · 예상 {counts.fixtures}경기</p>
    {error && <AlertBanner tone="warning" message={error} />}{ConfirmModal}
  </section>;
}
