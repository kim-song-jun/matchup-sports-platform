'use client';
import { useRef, useState } from 'react';
import { AdminButton } from '@/components/admin';
import { AlertBanner, SectionTitle } from '@/components/v1-ui/primitives';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { initialStagePlan, rankedLeagueStagePlan, stagePlanCounts, stagePlanError } from '@/lib/stage-plan';
import { randomUuid } from '@/lib/uuid';
import type { StagePlan, StagePool } from '@/types/stage-plan';
import { StagePlanVisualFlow } from './stage-plan-visual-flow';
import { StageSourceEditor } from './stage-source-editor';
import { SixTeamOrderEditor } from '@/components/admin/tournaments/six-team-order-editor';
import { DEFAULT_SIX_TEAM_DIRECT_FINAL_ORDER } from '@/lib/tournament-tie-break';
import { ChevronDown } from 'lucide-react';
export const stageControl = 'tm-input min-h-11 min-w-0 w-full';
function groupToKnockoutStagePlan(teamCount: number): StagePlan {
  const safeTeams = Math.max(4, Math.min(128, teamCount));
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

function topBottomFinalsStagePlan(teamCount: number): StagePlan {
  const safeTeams = Math.max(4, Math.min(128, teamCount));
  const poolCount = 2;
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
            name: '상위 4강 결선',
            format: 'knockout',
            capacity: 4,
            legs: 1,
            thirdPlace: true,
            overallRankStart: 1,
            sources: [
              { poolKey: prelimPools[0].key, rank: 1 },
              { poolKey: prelimPools[1].key, rank: 2 },
              { poolKey: prelimPools[1].key, rank: 1 },
              { poolKey: prelimPools[0].key, rank: 2 },
            ],
          },
          {
            key: 'lower-league',
            name: '하위 순위 결정전',
            format: 'league',
            capacity: Math.max(2, safeTeams - 4),
            legs: 1,
            overallRankStart: 5,
            sources: prelimPools.flatMap((pool) =>
              Array.from({ length: Math.max(0, pool.capacity - 2) }, (_, idx) => ({
                poolKey: pool.key,
                rank: idx + 3,
              })),
            ).slice(0, Math.max(2, safeTeams - 4)),
          },
        ],
      },
    ],
  };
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
        .flatMap((sibling) => sibling.sources.map((src) => `${src.poolKey}:${src.rank}`)),
    );
    const ordered: { poolKey: string; rank: number }[] = [];
    const collectRoundRobin = (poolList: StagePool[]) => {
      const maxCap = poolList.reduce((max, item) => Math.max(max, item.capacity), 0);
      for (let rank = 1; rank <= maxCap; rank++) {
        for (const origin of poolList) {
          if (rank > origin.capacity) continue;
          const id = `${origin.key}:${rank}`;
          if (usedBySiblings.has(id)) continue;
          if (!ordered.some((item) => item.poolKey === origin.key && item.rank === rank)) {
            ordered.push({ poolKey: origin.key, rank });
          }
        }
      }
    };
    collectRoundRobin(prevPools);
    if (ordered.length < pool.capacity) collectRoundRobin(earlierPools);
    const sources = Array.from({ length: pool.capacity }, (_, idx) => ordered[idx] ?? { poolKey: '', rank: 1 });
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
    <p className="tm-text-label text-[var(--text-muted)]">한 단계만 만들어도 돼요. 단계마다 여러 풀리그·토너먼트를 두고, 다음 단계의 진출 출처를 연결해요. 승점은 편성마다 새로 시작해요.</p>
    <fieldset disabled={disabled} className="space-y-5 min-w-0">
      <label className="flex min-h-11 items-center gap-2 tm-text-label"><input type="checkbox" checked={value.autoAdvance === true} onChange={e => onChange({ ...value, autoAdvance: e.target.checked })} />공식 순위가 확정되면 다음 단계 참가팀 자동 확정 · 동률은 운영자가 결정</label>
      <div className="flex flex-wrap gap-2">
        <AdminButton type="button" variant="secondary" onClick={() => void applyPreset(initialStagePlan())}>단일 리그로 시작</AdminButton>
        <AdminButton type="button" variant="secondary" onClick={() => void applyPreset(groupToKnockoutStagePlan(counts.teams))}>조별리그 → 결선 토너먼트</AdminButton>
        <AdminButton type="button" variant="secondary" onClick={() => void applyPreset(topBottomFinalsStagePlan(counts.teams))}>조별리그 → 상위·하위 결선</AdminButton>
        <AdminButton type="button" variant="secondary" onClick={() => void applyPreset(rankedLeagueStagePlan())}>20팀 순위별 리그 템플릿</AdminButton>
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
        {stage.pools.map((pool, pi) => <details
          key={pool.key}
          ref={(node) => {
            if (node) poolRefs.current.set(pool.key, node);
            else poolRefs.current.delete(pool.key);
          }}
          open={stage.pools.length === 1}
          className="group min-w-0 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4"
        >
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 tm-text-label"><span>{pool.name} · {pool.capacity}팀 · {pool.format === 'league' ? '풀리그' : '토너먼트'}</span><ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
          <div className="grid gap-3 sm:grid-cols-2"><label className="tm-text-label">편성 이름<input className={stageControl} maxLength={60} value={pool.name} onChange={e => edit(si, pi, { name: e.target.value })} /></label>
          <label className="tm-text-label">경기 방식<select className={stageControl} value={pool.format} onChange={e => edit(si, pi, { format: e.target.value as StagePool['format'], legs: 1, thirdPlace: false, sixTeamFinalBye: false, sixTeamDirectFinalOrder: undefined, seeding: 'fixed' })}><option value="league">풀리그</option><option value="knockout">토너먼트</option></select></label>
          <label className="tm-text-label">참가 자리 수<input className={stageControl} type="number" min={2} max={64} value={pool.capacity} onChange={e => { const capacity = Number(e.target.value); edit(si, pi, { capacity, ...(capacity !== 6 ? { sixTeamFinalBye: false, sixTeamDirectFinalOrder: undefined } : {}), ...(capacity !== 12 ? { seeding: 'fixed' } : {}), ...(capacity < 4 ? { thirdPlace: false } : {}), sources: si === 0 ? [] : Array.from({ length: Math.min(64, Math.max(0, capacity)) }, (_, i) => pool.sources[i] ?? { poolKey: '', rank: 1 }) }); }} /></label>
          {pool.format === 'league' && <label className="tm-text-label">회전 수<select className={stageControl} value={pool.legs} onChange={e => edit(si, pi, { legs: Number(e.target.value) as 1 | 2 })}><option value={1}>1회전 · 상대마다 한 경기</option><option value={2}>2회전 · 상대마다 두 경기</option></select></label>}</div>
          {pool.format === 'knockout' && <label className="flex min-h-11 items-center gap-2 tm-text-label"><input type="checkbox" checked={pool.thirdPlace === true} disabled={pool.capacity < 4 || pool.sixTeamFinalBye} onChange={e => edit(si, pi, { thirdPlace: e.target.checked })} />3·4위전 진행</label>}
          {pool.format === 'knockout' && pool.capacity === 6 && <label className="flex min-h-11 items-center gap-2 tm-text-label"><input type="checkbox" checked={pool.sixTeamFinalBye === true} onChange={e => edit(si, pi, { sixTeamFinalBye: e.target.checked, thirdPlace: false, sixTeamDirectFinalOrder: undefined })} />6강 결승 직행 · 첫 경기 승자 3팀 중 성적 비교 · 동률은 운영자 결정</label>}
          {pool.sixTeamFinalBye && <SixTeamOrderEditor order={pool.sixTeamDirectFinalOrder ?? [...DEFAULT_SIX_TEAM_DIRECT_FINAL_ORDER]} onChange={order => edit(si, pi, { sixTeamDirectFinalOrder: order })} />}
          {si === value.stages.length - 1 && <label className="block tm-text-label">전체 순위 시작 번호 · 비우면 편성 순위만 표시<input className={stageControl} type="number" min={1} max={counts.teams} value={pool.overallRankStart ?? ''} onChange={e => edit(si, pi, { overallRankStart: e.target.value === '' ? undefined : Number(e.target.value) })} /><span className="tm-text-caption">이 편성의 1위부터 {pool.format === 'league' ? pool.capacity : pool.thirdPlace ? 4 : 2}개 순위를 전체 순위 구간에 연결해요.</span></label>}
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
        </details>)}
        <div className="flex flex-wrap gap-2"><AdminButton type="button" variant="secondary" disabled={stage.pools.length >= 16} onClick={() => onChange({ ...value, stages: value.stages.map((s, i) => i === si ? { ...s, pools: [...s.pools, makePool(`편성 ${s.pools.length + 1}`, si)] } : s) })}>편성 추가</AdminButton>
        <AdminButton type="button" variant="secondary" disabled={value.stages.length === 1} onClick={() => onChange({ ...value, stages: value.stages.filter(s => s.key !== stage.key) })}>단계 삭제</AdminButton></div>
      </section>)}
      <AdminButton type="button" variant="secondary" disabled={value.stages.length >= 8} onClick={() => onChange({ ...value, stages: [...value.stages, { key: randomUuid(), name: `${value.stages.length + 1}단계`, pools: [makePool('본선 편성', value.stages.length)] }] })}>다음 단계 추가</AdminButton>
    </fieldset>
    <p className="tm-text-body font-semibold" role="status">모집 {counts.teams}팀 · {value.stages.length}단계 · 예상 {counts.fixtures}경기</p>
    {error && <AlertBanner tone="warning" message={error} />}{ConfirmModal}
  </section>;
}
