'use client';

import { ArrowRight, GitBranch, Plus, RefreshCw } from 'lucide-react';
import type { CompetitionStage, StagePlan, StagePool } from '@/types/stage-plan';

interface StagePlanVisualFlowProps {
  plan: StagePlan;
  mode: 'edit' | 'navigate';
  selectedPoolKey?: string;
  disabled?: boolean;
  onSelectPool?: (stageKey: string, poolKey: string) => void;
  onTogglePoolFormat?: (stageIndex: number, poolIndex: number) => void;
  onAddPool?: (stageIndex: number) => void;
  onAddStage?: () => void;
}

function poolMatchCount(pool: Partial<StagePool>): number | null {
  if (typeof pool.capacity !== 'number' || !Number.isFinite(pool.capacity)) return null;
  if (pool.format === 'league') {
    const legs = pool.legs === 2 ? 2 : 1;
    return Math.max(0, Math.round((pool.capacity * (pool.capacity - 1)) / 2) * legs);
  }
  if (pool.knockoutStopAt !== undefined) {
    return Math.max(0, pool.capacity - pool.knockoutStopAt);
  }
  return Math.max(0, pool.capacity - 1 + (pool.thirdPlace ? 1 : 0));
}

function summarizeSources(pool: Partial<StagePool>, originPools: Map<string, string>): string[] {
  const sources = Array.isArray(pool.sources) ? pool.sources : [];
  if (sources.length === 0) return [];
  const byPool = new Map<string, Set<number>>();
  let missingCount = 0;
  let directEntryCount = 0;

  for (const src of sources) {
    if (src.directEntry) {
      directEntryCount += 1;
      continue;
    }
    if (!src.poolKey) {
      missingCount += 1;
      continue;
    }
    const label = originPools.get(src.poolKey) ?? src.poolKey;
    const ranks = byPool.get(label) ?? new Set<number>();
    ranks.add(src.rank);
    byPool.set(label, ranks);
  }

  const chips: string[] = [];
  for (const [label, ranks] of byPool.entries()) {
    const sorted = [...ranks].sort((a, b) => a - b);
    chips.push(`${label} ${sorted.join('·')}위`);
  }
  if (directEntryCount > 0) {
    chips.push(`시드 직행 ${directEntryCount}자리`);
  }
  if (missingCount > 0) {
    chips.push(`미연결 ${missingCount}자리`);
  }
  return chips;
}

/**
 * 단계(예선 -> 본선 -> 결선)와 풀리그·토너먼트 편성의 흐름을 한눈에 보고
 * 바로 선택하거나(navigate) 구성을 추가·전환(edit)하는 시각 플로우 다이어그램.
 */
export function StagePlanVisualFlow({
  plan,
  mode,
  selectedPoolKey,
  disabled = false,
  onSelectPool,
  onTogglePoolFormat,
  onAddPool,
  onAddStage,
}: StagePlanVisualFlowProps) {
  const stages: CompetitionStage[] = Array.isArray(plan?.stages) ? plan.stages : [];
  if (stages.length === 0) return null;

  const poolNameMap = new Map<string, string>();
  for (const st of stages) {
    for (const p of st.pools ?? []) {
      poolNameMap.set(p.key, p.name);
    }
  }

  return (
    <section
      aria-label="단계별 구조 흐름도"
      className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-3.5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch size={15} aria-hidden="true" className="text-[var(--blue600)]" />
          <h3 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
            단계·편성 흐름도
          </h3>
          <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            {mode === 'edit'
              ? '카드를 누르면 아래 세부 설정으로 이동하고, 방식을 바로 바꿀 수 있어요'
              : '편성 카드를 누르면 해당 조·토너먼트 대진으로 바로 이동해요'}
          </span>
        </div>
        {mode === 'edit' && onAddStage ? (
          <button
            type="button"
            disabled={disabled || stages.length >= 8}
            onClick={onAddStage}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)] hover:bg-[var(--card-surface-muted)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={13} aria-hidden="true" />
            다음 단계
          </button>
        ) : null}
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="flex min-w-max items-stretch gap-2.5">
          {stages.map((stage, stageIndex) => {
            const pools = stage.pools ?? [];
            const stageTeamTotal = pools.reduce(
              (sum, pool) => sum + (typeof pool.capacity === 'number' ? pool.capacity : 0),
              0,
            );
            return (
              <div key={stage.key} className="flex items-stretch gap-2.5">
                <div className="flex w-[256px] shrink-0 flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-3">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-[var(--surface-soft)] px-1.5 text-[length:var(--font-size-micro)] font-bold tabular-nums text-[var(--text-body)]">
                        {stageIndex + 1}단계
                      </span>
                      <span className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                        {stage.name}
                      </span>
                    </div>
                    {stageTeamTotal > 0 ? (
                      <span className="shrink-0 text-[length:var(--font-size-micro)] font-semibold tabular-nums text-[var(--text-muted)]">
                        {stageTeamTotal}자리
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-1 flex-col gap-2">
                    {pools.map((pool, poolIndex) => {
                      const isSelected = selectedPoolKey === pool.key;
                      const isLeague = pool.format === 'league';
                      const matches = poolMatchCount(pool);
                      const sourceChips = stageIndex > 0 ? summarizeSources(pool, poolNameMap) : [];
                      return (
                        <div
                          key={pool.key}
                          className={`rounded-xl border p-2.5 transition-colors ${
                            isSelected
                              ? 'border-[var(--blue500)] bg-[var(--tint-blue)]/35 ring-1 ring-[var(--blue500)]'
                              : 'border-[var(--border)] bg-[var(--card-surface)] hover:border-[var(--grey400)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectPool?.(stage.key, pool.key)}
                              aria-pressed={selectedPoolKey !== undefined ? isSelected : undefined}
                              className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                            >
                              <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                                {pool.name}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-1">
                                <span
                                  className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold ${
                                    isLeague
                                      ? 'bg-[var(--tint-emerald)] text-[var(--emerald700)]'
                                      : 'bg-[var(--tint-blue)] text-[var(--blue700)]'
                                  }`}
                                >
                                  {isLeague ? '풀리그' : '토너먼트'}
                                </span>
                                {typeof pool.capacity === 'number' ? (
                                  <span className="inline-flex items-center rounded-md bg-[var(--surface-soft)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-medium tabular-nums text-[var(--text-body)]">
                                    {pool.capacity}팀
                                  </span>
                                ) : null}
                                {!isLeague && pool.knockoutStopAt !== undefined ? (
                                  <span className="inline-flex items-center rounded-md bg-[var(--surface-soft)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold tabular-nums text-[var(--text-body)]">
                                    상위 {pool.knockoutStopAt}팀 진출
                                  </span>
                                ) : null}
                                {matches !== null ? (
                                  <span className="text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                                    {matches}경기
                                  </span>
                                ) : null}
                              </div>
                            </button>

                            {mode === 'edit' && onTogglePoolFormat ? (
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => onTogglePoolFormat(stageIndex, poolIndex)}
                                title={isLeague ? '토너먼트로 전환' : '풀리그로 전환'}
                                aria-label={`${pool.name} 방식 전환 (${isLeague ? '토너먼트' : '풀리그'})`}
                                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-soft)] px-2 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-body)] hover:bg-[var(--card-surface-muted)] disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <RefreshCw size={11} aria-hidden="true" />
                                전환
                              </button>
                            ) : null}
                          </div>

                          {sourceChips.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1 border-t border-[var(--border)]/60 pt-1.5">
                              {sourceChips.map((chip) => (
                                <span
                                  key={chip}
                                  className="inline-flex items-center rounded bg-[var(--surface-soft)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] text-[var(--text-muted)]"
                                >
                                  {chip}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>

                  {mode === 'edit' && onAddPool ? (
                    <button
                      type="button"
                      disabled={disabled || pools.length >= 16}
                      onClick={() => onAddPool(stageIndex)}
                      className="mt-auto inline-flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-soft)] text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)] hover:bg-[var(--card-surface-muted)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Plus size={13} aria-hidden="true" />
                      편성 추가
                    </button>
                  ) : null}
                </div>

                {stageIndex < stages.length - 1 ? (
                  <div className="flex shrink-0 items-center justify-center px-0.5 text-[var(--text-muted)]" aria-hidden="true">
                    <ArrowRight size={16} />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
