'use client';
import { stageOriginRankLabel } from '@/lib/stage-plan';
import type { StagePool, StageSource } from '@/types/stage-plan';
import { stageControl } from './stage-plan-editor';

export function StageSourceEditor({ source, index, origins, onChange }: { source: StageSource; index: number; origins: StagePool[]; onChange: (source: StageSource) => void }) {
  const isDirectEntry = source.directEntry === true;
  const comparable = origins.filter(pool => pool.format === 'league' && pool.capacity >= source.rank);
  return (
    <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="tm-text-label font-semibold text-[var(--text-strong)]">{index + 1}번 자리</span>
        <div role="radiogroup" aria-label={`${index + 1}번 자리 참가 방식`} className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-soft)] p-0.5">
          <button
            type="button"
            role="radio"
            aria-checked={!isDirectEntry}
            onClick={() => onChange({ poolKey: source.poolKey, rank: source.rank || 1 })}
            className={`rounded-md px-2.5 py-1 text-[length:var(--font-size-caption)] font-semibold transition-colors ${
              !isDirectEntry
                ? 'bg-[var(--card-surface)] text-[var(--blue700)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-strong)]'
            }`}
          >
            이전 단계 진출
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={isDirectEntry}
            onClick={() => onChange({ poolKey: '', rank: 1, directEntry: true })}
            className={`rounded-md px-2.5 py-1 text-[length:var(--font-size-caption)] font-semibold transition-colors ${
              isDirectEntry
                ? 'bg-[var(--card-surface)] text-[var(--blue700)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-strong)]'
            }`}
          >
            시드 직행 (이 단계부터 참가)
          </button>
        </div>
      </div>

      {isDirectEntry ? (
        <p className="tm-text-caption text-[var(--text-muted)]">
          이전 단계를 거치지 않고 이 단계에서 새로 합류하는 시드 팀을 직접 배정해요.
        </p>
      ) : (
        <>
          <label className="block tm-text-label">
            <span className="sr-only">{index + 1}번 자리</span>
            <select
              className={stageControl}
              value={source.poolKey ? `${source.poolKey}:${source.rank}` : ''}
              onChange={event => {
                if (!event.target.value) {
                  onChange({ poolKey: '', rank: 1 });
                  return;
                }
                const split = event.target.value.lastIndexOf(':');
                onChange({ poolKey: event.target.value.slice(0, split), rank: Number(event.target.value.slice(split + 1)) });
              }}
            >
              <option value="">이전 편성과 순위 선택</option>
              {origins.flatMap(pool =>
                Array.from({ length: pool.capacity }, (_, i) => (
                  <option key={`${pool.key}:${i + 1}`} value={`${pool.key}:${i + 1}`}>
                    {stageOriginRankLabel(pool, i + 1)}
                  </option>
                )),
              )}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 tm-text-label">
            <input
              type="checkbox"
              checked={Boolean(source.comparisonPoolKeys)}
              disabled={!source.poolKey || comparable.length < 2 || !comparable.some(pool => pool.key === source.poolKey)}
              onChange={event =>
                onChange(
                  event.target.checked
                    ? { ...source, comparisonPoolKeys: comparable.map(pool => pool.key), comparisonPosition: 1 }
                    : { poolKey: source.poolKey, rank: source.rank },
                )
              }
            />
            같은 순위끼리 조간 비교 · 와일드카드
          </label>
          {source.comparisonPoolKeys && (
            <fieldset className="space-y-2">
              <legend className="tm-text-label">비교할 편성</legend>
              {comparable.map(pool => (
                <label key={pool.key} className="flex min-h-11 items-center gap-2 tm-text-label">
                  <input
                    type="checkbox"
                    checked={source.comparisonPoolKeys!.includes(pool.key)}
                    disabled={pool.key === source.poolKey}
                    onChange={event =>
                      onChange({
                        ...source,
                        comparisonPoolKeys: event.target.checked
                          ? [...source.comparisonPoolKeys!, pool.key]
                          : source.comparisonPoolKeys!.filter(key => key !== pool.key),
                      })
                    }
                  />
                  {pool.name} {source.rank}위
                </label>
              ))}
              <label className="block tm-text-label">
                조간 비교 순위
                <input
                  className={stageControl}
                  type="number"
                  min={1}
                  max={source.comparisonPoolKeys.length}
                  value={source.comparisonPosition ?? 1}
                  onChange={event => onChange({ ...source, comparisonPosition: Number(event.target.value) })}
                />
              </label>
              <p className="tm-text-caption">경기당 승점 → 득실차 → 득점 → 최소 실점 → 페어플레이 순서로 비교해요. 동률은 사유와 함께 운영자가 결정해요.</p>
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}
