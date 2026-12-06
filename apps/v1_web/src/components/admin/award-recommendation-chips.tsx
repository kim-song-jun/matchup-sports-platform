'use client';

import { AdminButton } from '@/components/admin/admin-button';
import { competitionRanks } from '@/lib/competition-ranks';
import type { V1AdminTournamentPlayerRecordRow } from '@/types/api';

/**
 * 회고 STATS-3 — 수상 탭의 추천 근거 chip (프레젠테이셔널).
 *
 * "득점왕이 누구인지"를 어드민이 스코어시트를 수작업으로 세지 않아도 되게, 공식
 * 결과 집계의 상위 후보를 chip으로 보여주고 탭하면 수상 항목이 미리 채워진 채
 * 추가된다. 데이터는 **비게이팅 어드민 랭킹**(`useV1AdminTournamentPlayerRecords`)
 * — 공개 랭킹을 쓰면 미동의 1위가 조용히 빠져 틀린 추천이 된다.
 *
 * 기존 수동 입력 경로는 그대로 두고 추가만 한다(감사 보고서의 원 설계).
 */
export type AwardRecommendation = {
  kind: 'goals' | 'assists';
  row: V1AdminTournamentPlayerRecordRow;
};

/** 이 순위 이내만 보여준다. 개수가 아니라 순위 기준이라 같은 순위 선수는 전원 보인다. */
const TOP_RANK = 3;

type RankedRow = { row: V1AdminTournamentPlayerRecordRow; rank: number; shared: boolean };

function rankRows(rows: V1AdminTournamentPlayerRecordRow[], valueOf: (row: V1AdminTournamentPlayerRecordRow) => number): RankedRow[] {
  const ranks = competitionRanks(rows.map(valueOf));
  return rows
    .map((row, index) => ({ row, rank: ranks[index], shared: ranks.filter((rank) => rank === ranks[index]).length > 1 }))
    .filter(({ rank }) => rank <= TOP_RANK);
}

export function AwardRecommendationChips({
  goals,
  assists,
  isPending = false,
  isError = false,
  isPicked,
  onRetry,
  onPick,
}: {
  goals: V1AdminTournamentPlayerRecordRow[] | undefined;
  assists: V1AdminTournamentPlayerRecordRow[] | undefined;
  isPending?: boolean;
  /** 조회 실패를 조용히 숨기면 "기록 없음"으로 오독된다(리뷰 지적) — 명시 렌더. */
  isError?: boolean;
  isPicked?: (recommendation: AwardRecommendation) => boolean;
  onRetry?: () => void;
  onPick: (recommendation: AwardRecommendation) => void;
}) {
  if (isPending) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="추천 근거를 불러오는 중이에요"
        className="tm-on-tint mb-3 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-3 animate-pulse"
      >
        <div className="h-3 w-48 rounded bg-[var(--border)] mb-2.5" />
        <div className="flex flex-wrap gap-2">
          <div className="h-9 w-28 rounded-lg bg-[var(--card-surface)]" />
          <div className="h-9 w-28 rounded-lg bg-[var(--card-surface)]" />
          <div className="h-9 w-24 rounded-lg bg-[var(--card-surface)]" />
        </div>
      </div>
    );
  }
  const groups: Array<{ kind: 'goals' | 'assists'; label: string; unit: string; rows: RankedRow[] }> = [
    { kind: 'goals' as const, label: '득점 상위', unit: '골', rows: rankRows(goals ?? [], (row) => row.goals) },
    { kind: 'assists' as const, label: '도움 상위', unit: '도움', rows: rankRows(assists ?? [], (row) => row.assists) },
  ].filter((group) => group.rows.length > 0);
  if (isError) {
    return (
      <div className="tm-on-tint mb-3 flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-3 py-2">
        <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          추천 근거(득점·도움 순위)를 불러오지 못했어요 — 기록이 없는 게 아니라 조회에 실패한 상태예요.
        </p>
        {onRetry ? (
          <AdminButton variant="secondary" size="sm" onClick={onRetry}>
            다시 시도
          </AdminButton>
        ) : null}
      </div>
    );
  }
  if (groups.length === 0) return null;

  return (
    <div className="tm-on-tint mb-3 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-3">
      <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)] mb-2">
        추천 근거 — 공식 결과 집계 기준, 탭하면 항목이 미리 채워져요
      </p>
      <div className="flex flex-col gap-2">
        {groups.map((group) => (
          <div key={group.kind} className="flex flex-wrap items-center gap-2">
            <span className="text-[length:var(--font-size-caption)] font-bold text-[var(--text-strong)] mr-1">{group.label}</span>
            {group.rows.map(({ row, rank, shared }, index) => {
              const rankLabel = `${shared ? '공동 ' : ''}${rank}위`;
              const picked = isPicked?.({ kind: group.kind, row }) ?? false;
              return (
                <button
                  key={`${row.userId ?? row.name}-${index}`}
                  type="button"
                  disabled={picked}
                  onClick={() => onPick({ kind: group.kind, row })}
                  className={[
                    'inline-flex items-center gap-1 min-h-[44px] px-3 rounded-lg border text-[length:var(--font-size-caption)] transition-colors',
                    picked
                      ? 'border-[var(--border)] bg-[var(--card-surface)]/70 text-[var(--text-muted)] cursor-not-allowed opacity-75'
                      : 'border-[var(--tint-blue-border)] bg-[var(--card-surface)] text-[var(--text-strong)] hover:bg-[var(--blue50)]',
                  ].join(' ')}
                  aria-label={`${group.label} ${rankLabel} ${row.name} ${group.kind === 'goals' ? row.goals : row.assists}${group.unit}${row.teamName ? ` (${row.teamName})` : ''} — ${picked ? '추가됨' : '수상 항목으로 추가'}`}
                >
                  <span className={picked ? 'font-bold text-[var(--text-muted)]' : 'font-bold text-[var(--blue700)]'}>{rankLabel}</span>
                  <span>{row.name}</span>
                  <span className="text-[var(--text-muted)]">
                    {group.kind === 'goals' ? row.goals : row.assists}{group.unit}
                    {row.teamName ? ` · ${row.teamName}` : ''}
                  </span>
                  {picked ? (
                    <span className="ml-0.5 rounded-full bg-[var(--surface-soft)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
                      추가됨
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
