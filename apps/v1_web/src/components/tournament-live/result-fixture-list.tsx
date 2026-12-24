import { useId } from 'react';
import { AdminLinkButton } from '@/components/admin/admin-button';
import { ResultListBadge, WarningBadge } from '@/components/tournament-ops/badges';
import { formatGameResultScore, formatPenaltyShootout, readGameResultScore } from '@/lib/game-result-score';
import { kstTimeLabel } from './ops-board-model';
import type { TournamentOperationsBoardItem } from '@/hooks/use-tournament-result-review';
import type { V1TournamentOperationsWarningCode } from '@/types/api';

export type ResultListItem = TournamentOperationsBoardItem & { gameId: string };

interface ResultFixtureListProps {
  pending: readonly ResultListItem[];
  confirmed: readonly ResultListItem[];
  /** 무효 처리된 결과. 없으면 묶음을 그리지 않는다. */
  voided: readonly ResultListItem[];
  selectedFixtureId: string | null;
  onSelect: (item: ResultListItem) => void;
  titleFor: (item: ResultListItem) => string;
  boardHref: string;
  /** 검토 기한을 넘긴 경기. 시계에 따라 달라져 보드의 안정 경고가 아니라 따로 온다. */
  overdueFixtureIds: ReadonlySet<string>;
}

function metaOf(item: ResultListItem): string {
  return [
    item.fieldName,
    item.scheduledAt ? kstTimeLabel(item.scheduledAt) : null,
    typeof item.fixtureNumber === 'number' ? `${item.fixtureNumber}번 경기` : null,
  ]
    .filter((part): part is string => part !== null && part !== '')
    .join(' · ');
}

/** 확정 대기 줄에서 처리 전에 알아야 하는 경고만 모은다. */
function pendingWarnings(item: ResultListItem, overdue: boolean): V1TournamentOperationsWarningCode[] {
  const codes: V1TournamentOperationsWarningCode[] = [];
  if (item.warnings.includes('MISSING_SCORER')) codes.push('MISSING_SCORER');
  if (overdue) codes.push('RESULT_REVIEW_OVERDUE');
  return codes;
}

function Row({ item, kind, selected, onSelect, title, overdue }: { item: ResultListItem; kind: 'pending' | 'confirmed' | 'void'; selected: boolean; onSelect: (item: ResultListItem) => void; title: string; overdue: boolean }) {
  const warnings = kind === 'pending' ? pendingWarnings(item, overdue) : [];
  const result = kind === 'confirmed' ? readGameResultScore(item.currentScore) : null;
  // 줄이 좁아 승부차기는 점수 아래 줄에 두고 선축은 뺀다 — 선축은 고른 경기의 결과 패널에 나온다.
  const penalties = result?.penalties ? formatPenaltyShootout({ home: result.penalties.home, away: result.penalties.away }) : null;
  const meta = metaOf(item);
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(item)}
        className={`flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px] ${
          selected
            ? 'bg-[var(--blue50)] shadow-[inset_3px_0_0_var(--blue500)]'
            : 'bg-[var(--card-surface)] hover:bg-[var(--surface-soft)]'
        }`}
      >
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">{title}</span>
          {meta ? (
            // 고른 줄은 연파랑 바탕이라 회색 글자가 4.5:1 에 못 미친다 — 본문 회색으로 한 단계 올린다.
            <span className={`mt-0.5 block text-[length:var(--font-size-caption)] tabular-nums ${selected ? 'text-[var(--text-body)]' : 'text-[var(--text-muted)]'}`}>{meta}</span>
          ) : null}
          {warnings.length > 0 ? (
            <span className="mt-1 flex flex-wrap gap-1">
              {warnings.map((code) => (
                <WarningBadge key={code} code={code} onSelected={selected} />
              ))}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          {result ? (
            <span className="min-w-[36px] text-right tabular-nums">
              <span className="block text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{formatGameResultScore(item.currentScore)}</span>
              {penalties ? (
                <span className={`block whitespace-nowrap text-[length:var(--font-size-caption)] ${selected ? 'text-[var(--text-body)]' : 'text-[var(--text-muted)]'}`}>{penalties}</span>
              ) : null}
            </span>
          ) : null}
          <ResultListBadge kind={kind} onSelected={selected} />
        </span>
      </button>
    </li>
  );
}

/** 끝난 경기를 확정 대기와 확정됨 두 묶음으로 보여 준다. 대기 줄의 점수는 패널에서 본다. */
export function ResultFixtureList({ pending, confirmed, voided, selectedFixtureId, onSelect, titleFor, boardHref, overdueFixtureIds }: ResultFixtureListProps) {
  const pendingId = useId();
  const confirmedId = useId();
  const voidedId = useId();
  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby={pendingId} className="flex flex-col gap-1.5">
        <h2 id={pendingId} className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
          확정 대기 {pending.length}
        </h2>
        {pending.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 py-3">
            <p className="font-medium text-[var(--text-strong)]">지금 확정할 결과가 없어요</p>
            <AdminLinkButton href={boardHref} variant="accent" size="sm">
              운영 보드로 가기
            </AdminLinkButton>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
            <ul className="divide-y divide-[var(--list-row-border)]" role="list">
              {pending.map((item) => (
                <Row key={item.fixtureId} item={item} kind="pending" selected={item.fixtureId === selectedFixtureId} onSelect={onSelect} title={titleFor(item)} overdue={overdueFixtureIds.has(item.fixtureId)} />
              ))}
            </ul>
          </div>
        )}
      </section>
      <section aria-labelledby={confirmedId} className="flex flex-col gap-1.5">
        <h2 id={confirmedId} className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
          확정됨 {confirmed.length}
        </h2>
        {confirmed.length === 0 ? (
          <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">아직 확정된 결과가 없어요.</p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
            <ul className="divide-y divide-[var(--list-row-border)]" role="list">
              {confirmed.map((item) => (
                <Row key={item.fixtureId} item={item} kind="confirmed" selected={item.fixtureId === selectedFixtureId} onSelect={onSelect} title={titleFor(item)} overdue={false} />
              ))}
            </ul>
          </div>
        )}
      </section>
      {voided.length > 0 ? (
        <section aria-labelledby={voidedId} className="flex flex-col gap-1.5">
          <h2 id={voidedId} className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
            결과 무효 {voided.length}
          </h2>
          <div className="overflow-hidden rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
            <ul className="divide-y divide-[var(--list-row-border)]" role="list">
              {voided.map((item) => (
                <Row key={item.fixtureId} item={item} kind="void" selected={item.fixtureId === selectedFixtureId} onSelect={onSelect} title={titleFor(item)} overdue={false} />
              ))}
            </ul>
          </div>
        </section>
      ) : null}
    </div>
  );
}
