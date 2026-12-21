'use client';

import { useRef, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { onRadioFocusKeyDown, rovingTabIndexes } from '@/components/v1-ui/roving-focus';

export interface RecordFilterDropdownOption {
  /** 선택값을 가리키는 안정된 식별자. 「전체」 줄은 빈 문자열을 쓴다. */
  readonly id: string;
  readonly label: string;
  /** 줄 오른쪽의 경기 수. 지금 고른 다른 조건과 맞는 숫자가 없으면 `null` — 숫자를 지어내지 않고 비워 둔다. */
  readonly count: number | null;
  /** 이름 옆 작은 꼬리표(「통산」「진행 중」「이전 팀」). */
  readonly tag?: string;
}

/**
 * 기록 필터 시트의 선택 칸(2026-12-21 사용자 확정) — 누르면 칸 바로 아래에 목록이 열리고, 하나를 고르면 닫힌다.
 * 한 시트 안에서 칸은 하나만 열려 있게 호출부가 `open` 을 쥔다. 고른 값은 시트의 [적용하기]를 눌러야 반영된다.
 */
export function RecordFilterDropdown({
  label,
  valueLabel,
  valueCount,
  options,
  selectedId,
  open,
  onOpenChange,
  onSelect,
  disabled = false,
  footer,
}: {
  /** 칸 위의 이름(「팀」「시즌」). 접근성 이름에도 쓴다. */
  label: string;
  valueLabel: string;
  valueCount: number | null;
  options: readonly RecordFilterDropdownOption[];
  selectedId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (id: string) => void;
  disabled?: boolean;
  /** 목록 맨 아래에 붙는 버튼(예: [이전 시즌 N개 더 보기]). 라디오가 아니라서 화살표 이동에 끼지 않는다. */
  footer?: ReactNode;
}) {
  const tabStops = rovingTabIndexes(options.map((option) => ({ selected: option.id === selectedId })));
  const fieldRef = useRef<HTMLButtonElement>(null);
  // 고르면 호출부가 목록을 닫는다 — 포커스가 있던 줄도 함께 사라지므로, 칸 버튼으로 되돌려 키보드·스크린리더가 길을 잃지 않게 한다.
  const selectOption = (id: string) => {
    onSelect(id);
    fieldRef.current?.focus();
  };
  return (
    <div className="tm-record-dd">
      <button
        ref={fieldRef}
        type="button"
        className={`tm-record-dd-field${open ? ' is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${valueLabel}`}
        disabled={disabled}
        onClick={() => onOpenChange(!open)}
      >
        <span className="tm-record-dd-value">{valueLabel}</span>
        {valueCount !== null ? <span className="tm-record-dd-count tab-num">{`${valueCount}경기`}</span> : null}
        <ChevronDown size={18} aria-hidden="true" className="tm-record-dd-chevron" />
      </button>
      {open && !disabled ? (
        <div className="tm-record-dd-list tm-team-records-season-list" role="radiogroup" aria-label={label} onKeyDown={onRadioFocusKeyDown}>
          {options.map((option, index) => {
            const checked = option.id === selectedId;
            return (
              <button
                key={option.id || 'all'}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={tabStops[index]}
                className={`tm-team-records-season-row${checked ? ' is-checked' : ''}`}
                onClick={() => selectOption(option.id)}
              >
                <span className="tm-team-records-season-name">
                  <span className="tm-record-dd-option-label">{option.label}</span>
                  {option.tag ? <span className="tm-team-records-season-tag">{option.tag}</span> : null}
                </span>
                {option.count !== null ? <span className="tm-team-records-season-count tab-num">{`${option.count}경기`}</span> : null}
                <span className="tm-team-records-season-check" aria-hidden="true">{checked ? '✓' : ''}</span>
              </button>
            );
          })}
          {footer}
        </div>
      ) : null}
    </div>
  );
}
