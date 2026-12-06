'use client';

import { Plus, X } from 'lucide-react';
import { AdminButton } from '@/components/admin';
import { GroupedPrizes } from '@/components/tournaments/grouped-prizes';
import {
  PRIZE_CATEGORIES,
  prizeCategoryOf,
  type PrizeCategory,
  formatPrizeRowValue,
  prizeAmountDigits,
  serializePrizeRows,
} from '@/lib/prize-breakdown';
import { formatWithComma } from '@/lib/number-format';

export type TournamentPrizeRow = {
  id: string;
  category?: PrizeCategory;
  label: string;
  value: string;
};

type PrizeBreakdownEditorProps = {
  rows: TournamentPrizeRow[];
  onChange: (rows: TournamentPrizeRow[]) => void;
  prizePool: string;
  onPrizePoolChange: (value: string) => void;
  disabled?: boolean;
};

const MAX_PRIZE_ROWS = 12;
const LABEL_PLACEHOLDER: Record<PrizeCategory, string> = {
  '팀 시상': '예: 우승',
  '개인 시상': '예: 베스트 골키퍼',
  '기타 시상': '예: 참가상',
};
const LABEL_PRESETS: Record<PrizeCategory, readonly string[]> = {
  '팀 시상': ['우승', '준우승', '3위'],
  '개인 시상': ['MVP', '득점왕', '도움왕'],
  '기타 시상': ['참가상', '특별상'],
};

const fieldClass =
  'h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50';

export function PrizeBreakdownEditor({
  rows,
  onChange,
  prizePool,
  onPrizePoolChange,
  disabled = false,
}: PrizeBreakdownEditorProps) {
  const total = rows.reduce((sum, row) => sum + (prizeAmountDigits(row.value) ?? 0), 0);
  const pool = prizePool ? Number(prizePool) : null;
  const mismatch = total > 0 && pool !== null && total !== pool;

  const updateRow = (id: string, patch: Partial<Omit<TournamentPrizeRow, 'id'>>) => {
    onChange(rows.map((row) => (row.id === id ? { ...row, category: prizeCategoryOf(row), ...patch } : row)));
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <label htmlFor="tournament-prize-pool" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
          총상금
        </label>
        <div className="relative flex items-center">
          <input
            id="tournament-prize-pool"
            type="text"
            inputMode="numeric"
            value={formatWithComma(prizePool)}
            onChange={(event) => onPrizePoolChange(event.target.value.replace(/\D/g, ''))}
            disabled={disabled}
            placeholder="예: 1,000,000"
            className={`${fieldClass} pr-9`}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-muted)]"
          >
            원
          </span>
        </div>
      </div>

      <div className="grid gap-2">
        <div>
          <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">상금 배분</p>
          <p className="mt-0.5 text-[length:var(--font-size-caption)] leading-5 text-[var(--text-caption)]">
            트로피·상품권 같은 물품도 적어도 돼요.
          </p>
        </div>
        {rows.map((row, index) => {
          const category = prizeCategoryOf(row);
          return (
            <div
              key={row.id}
              className="grid grid-cols-[minmax(0,1fr)_44px] gap-2 sm:grid-cols-[112px_minmax(0,0.8fr)_minmax(0,1.2fr)_44px]"
            >
              <select
                value={category}
                onChange={(event) => updateRow(row.id, { category: event.target.value as PrizeCategory })}
                disabled={disabled}
                aria-label={`상금 항목 ${index + 1} 구분`}
                className="col-span-2 h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50 sm:col-span-1"
              >
                {PRIZE_CATEGORIES.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
              <input
                type="text"
                list={`tournament-prize-label-presets-${PRIZE_CATEGORIES.indexOf(category)}`}
                value={row.label}
                onChange={(event) => updateRow(row.id, { label: event.target.value.replaceAll('/', '·') })}
                disabled={disabled}
                maxLength={20}
                aria-label={`상금 항목 ${index + 1} 이름`}
                placeholder={LABEL_PLACEHOLDER[category]}
                className={fieldClass}
              />
              <input
                type="text"
                value={row.value}
                onChange={(event) => updateRow(row.id, { value: event.target.value.replaceAll('/', '·') })}
                disabled={disabled}
                maxLength={80}
                aria-label={`상금 항목 ${index + 1} 내용`}
                placeholder="예: 600,000원 또는 우승 트로피"
                className={`${fieldClass} col-span-2 col-start-1 row-start-3 sm:col-span-1 sm:col-start-3 sm:row-start-1`}
              />
              <AdminButton
                type="button"
                variant="ghost"
                size="md"
                onClick={() => onChange(rows.filter((candidate) => candidate.id !== row.id))}
                disabled={disabled}
                aria-label={`상금 항목 ${index + 1} 삭제`}
                className="col-start-2 row-start-2 h-[44px] w-[44px] px-0 text-[var(--text-caption)] hover:bg-[var(--red50)] hover:text-[var(--red700)] sm:col-start-4 sm:row-start-1"
              >
                <X size={17} aria-hidden="true" />
              </AdminButton>
            </div>
          );
        })}
        {PRIZE_CATEGORIES.map((category, categoryIndex) => (
          <datalist key={category} id={`tournament-prize-label-presets-${categoryIndex}`}>
            {LABEL_PRESETS[category].map((label) => (
              <option key={label} value={label} />
            ))}
          </datalist>
        ))}
        <AdminButton
          type="button"
          variant="accent"
          size="md"
          onClick={() => onChange([...rows, { id: createPrizeRowId(), category: '팀 시상', label: '', value: '' }])}
          disabled={disabled || rows.length >= MAX_PRIZE_ROWS}
          icon={<Plus size={16} aria-hidden="true" />}
          className="min-h-[44px] w-fit text-[length:var(--font-size-body-sm)]"
        >
          시상 추가
        </AdminButton>
        <p className="text-[length:var(--font-size-caption)] text-[var(--text-caption)]">시상 항목은 {MAX_PRIZE_ROWS}개까지 넣을 수 있어요.</p>
        <div className="flex flex-wrap items-center gap-2">
          {total > 0 ? (
            <span className={`text-[length:var(--font-size-caption)] ${mismatch ? 'font-semibold text-[var(--orange700)]' : 'text-[var(--text-caption)]'}`}>
              배분 합계 {formatWithComma(String(total))}원{mismatch ? ' · 총상금과 달라요' : ''}
            </span>
          ) : null}
          {mismatch ? (
            <AdminButton
              type="button"
              variant="secondary"
              size="md"
              onClick={() => onPrizePoolChange(String(total))}
              disabled={disabled}
              className="min-h-[44px] text-[length:var(--font-size-caption)]"
            >
              합계를 총상금으로
            </AdminButton>
          ) : null}
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
        <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-caption)]">공개 페이지 미리보기</p>
        <div className="mt-2 grid gap-2">
          {rows.some((row) => row.label.trim()) ? (
            <GroupedPrizes rows={rows
              .filter((row) => row.label.trim())
              .map((row) => ({ label: row.label, amount: row.value, category: prizeCategoryOf(row) }))} />
          ) : (
            <p className="text-[length:var(--font-size-body)] text-[var(--text-caption)]">상금 항목을 추가하면 여기에 바로 보여요.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function createPrizeRowId() {
  return `prize-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function serializeTournamentPrizeRows(rows: TournamentPrizeRow[]) {
  return serializePrizeRows(
    rows.map((row) => ({
      label: row.label,
      category: prizeCategoryOf(row),
      amount: formatPrizeRowValue(row.value),
    })),
  );
}
