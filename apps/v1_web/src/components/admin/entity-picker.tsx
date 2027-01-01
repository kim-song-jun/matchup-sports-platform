'use client';

import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

// ── Types ─────────────────────────────────────────────────────────────────
export interface EntityPickerItem {
  id: string;
  label: string;
  description?: string;
  /** true면 목록엔 보이되(숨기지 않고) 회색으로 표시하고 클릭/Enter로 선택할 수 없다. */
  disabled?: boolean;
  /** disabled일 때 항목 아래 표시할 "왜 선택할 수 없는지" 문구 — 컬러만으로 정보를 전달하지 않기 위해 항상 함께 노출한다. */
  disabledReason?: string;
}

interface EntityPickerProps {
  /** input id (label htmlFor 연결용) */
  id: string;
  value: EntityPickerItem | null;
  onChange: (item: EntityPickerItem | null) => void;
  /** 로컬 모드: 내부에서 입력어로 label/description 부분일치 필터 */
  items?: EntityPickerItem[];
  /** 서버 모드: 300ms debounce 후 호출. items는 호출자가 최신 결과로 갱신 */
  onSearch?: (q: string) => void;
  loading?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** true면 목록에 없는 입력도 Enter/blur 시 { id: '', label: 입력값 }로 onChange */
  allowFreeText?: boolean;
  emptyText?: string;
  /** 전달 시 목록 최상단에 "선택 해제" 옵션 노출 → onChange(null) */
  clearLabel?: string;
  /**
   * 서버 모드(onSearch 전달)에서도 검색어가 비어 있을 때 items를 그대로 보여준다.
   * 호출자가 포커스만으로도 기본 후보(예: 최근 팀)를 미리 fetch해둔 경우에 켠다.
   * 로컬 모드는 이미 기본으로 이렇게 동작해서 영향 없다.
   */
  showResultsWithoutQuery?: boolean;
}

type MenuEntry = { kind: 'clear' } | { kind: 'item'; item: EntityPickerItem };

// ── Component ─────────────────────────────────────────────────────────────
export function EntityPicker({
  id,
  value,
  onChange,
  items,
  onSearch,
  loading = false,
  placeholder = '검색',
  disabled = false,
  allowFreeText = false,
  emptyText = '검색 결과가 없어요',
  clearLabel,
  showResultsWithoutQuery = false,
}: EntityPickerProps) {
  const [inputValue, setInputValue] = useState('');
  const [debouncedValue, setDebouncedValue] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const menuId = `${id}-menu`;
  const isServerMode = !!onSearch;

  // Debounce raw input → drives onSearch (server mode) + local filter query
  useEffect(() => {
    const t = setTimeout(() => setDebouncedValue(inputValue.trim()), 300);
    return () => clearTimeout(t);
  }, [inputValue]);

  useEffect(() => {
    onSearch?.(debouncedValue);
    setHighlightIdx(-1);
    // onSearch identity is expected to be stable (caller-provided callback); only re-run on query change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedValue]);

  // External clear (e.g. parent resets selection) → reset internal search text
  useEffect(() => {
    if (value === null) {
      setInputValue('');
      setDebouncedValue('');
      setOpen(false);
      setHighlightIdx(-1);
    }
  }, [value]);

  const sourceItems = items ?? [];
  const displayItems = isServerMode
    ? sourceItems
    : debouncedValue
      ? sourceItems.filter((it) => {
          const q = debouncedValue.toLowerCase();
          return (
            it.label.toLowerCase().includes(q) ||
            (it.description ?? '').toLowerCase().includes(q)
          );
        })
      : sourceItems;

  const menuEntries: MenuEntry[] = [
    ...(clearLabel ? [{ kind: 'clear' as const }] : []),
    ...displayItems.map((item) => ({ kind: 'item' as const, item })),
  ];

  const hasQuery = debouncedValue.length > 0;
  const showMenu = open && (hasQuery || !isServerMode || !!clearLabel || (isServerMode && showResultsWithoutQuery));
  const safeHighlightIdx = highlightIdx >= 0 && highlightIdx < menuEntries.length ? highlightIdx : -1;

  // 가상 하이라이트: DOM focus를 옮기면 input blur → closeMenu로 메뉴가
  // 즉시 닫혀 키보드 선택이 불가능해진다. 포커스는 input에 고정하고
  // aria-activedescendant + 스크롤만 이동한다.
  function scrollHighlightIntoView(idx: number) {
    const els = menuRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
    els?.[idx]?.scrollIntoView({ block: 'nearest' });
  }

  function moveHighlight(dir: 1 | -1) {
    if (menuEntries.length === 0) return;
    const prev = safeHighlightIdx;
    const next = prev < 0 ? (dir === 1 ? 0 : menuEntries.length - 1) : (prev + dir + menuEntries.length) % menuEntries.length;
    setHighlightIdx(next);
    scrollHighlightIntoView(next);
  }

  function closeMenu() {
    setOpen(false);
    setHighlightIdx(-1);
  }

  function commitEntry(entry: MenuEntry) {
    // disabled 항목은 목록에서 숨기지 않되(왜 안 되는지 항상 같이 보여줌) 선택은 막는다.
    // 메뉴는 열어둬서 사용자가 다른 항목을 마저 고를 수 있게 한다.
    if (entry.kind === 'item' && entry.item.disabled) return;
    onChange(entry.kind === 'clear' ? null : entry.item);
    setInputValue('');
    setDebouncedValue('');
    closeMenu();
  }

  function commitFreeTextIfNeeded() {
    if (!allowFreeText) return;
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    onChange({ id: '', label: trimmed });
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      if (!showMenu) return;
      e.preventDefault();
      moveHighlight(1);
    } else if (e.key === 'ArrowUp') {
      if (!showMenu) return;
      e.preventDefault();
      moveHighlight(-1);
    } else if (e.key === 'Enter') {
      // 항상 막는다 — 안 막으면 상위 form submit으로 새서 의도치 않은 저장이 발생한다
      e.preventDefault();
      if (safeHighlightIdx >= 0) {
        commitEntry(menuEntries[safeHighlightIdx]);
      } else if (allowFreeText) {
        commitFreeTextIfNeeded();
        closeMenu();
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setInputValue('');
        setDebouncedValue('');
        closeMenu();
      }
    }
  }

  // ── Selected state — chip display + clear button ──────────────────────────
  // 고른 값은 자르지 않고 줄을 바꾼다 — 수상자 `실명 (닉네임)` 처럼 긴 라벨이 반 폭 칸(모바일 2열)에서 잘리던 자리다.
  if (value) {
    return (
      <div className="flex min-h-[var(--admin-field-h,36px)] items-center justify-between gap-2 rounded-lg border border-[var(--tint-blue-border)] bg-[var(--blue50)] px-3 py-1">
        <div className="flex flex-col min-w-0">
          <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--blue700)] break-words">
            {value.label}
          </span>
          {value.description && (
            <span className="text-[length:var(--font-size-micro)] text-[var(--blue700)] truncate">{value.description}</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onChange(null)}
          disabled={disabled}
          aria-label="선택 해제"
          className="relative tm-admin-hit flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--blue700)] transition-colors hover:bg-[var(--blue100)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:opacity-50"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }

  // ── Search state — input + dropdown menu ───────────────────────────────────
  return (
    <div className="relative">
      <div className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]">
        <Search size={14} aria-hidden="true" />
      </div>
      <input
        id={id}
        ref={inputRef}
        type="search"
        value={inputValue}
        onChange={(e) => {
          // 타이핑은 항상 "다시 찾고 싶다"는 의도다 — 목록을 연다.
          // commitEntry/외부 clear가 setInputValue('')로 값을 비우는 경로는 이 DOM 이벤트를
          // 거치지 않는 프로그램적 상태 갱신이라 여기서 재오픈되지 않는다(의도한 분리).
          setInputValue(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => {
          // 선택 직후엔 blur 없이 입력창에 포커스가 남아(메뉴 mousedown preventDefault 때문),
          // 이미 포커스된 입력을 재클릭해도 onFocus는 새로 안 뜬다. 클릭 자체도 재검색 의도로
          // 보고 열어준다 — onFocus는 그대로 두고 이 경로를 추가로 연다.
          setOpen(true);
        }}
        onBlur={() => {
          commitFreeTextIfNeeded();
          closeMenu();
        }}
        onKeyDown={handleInputKeyDown}
        placeholder={placeholder}
        disabled={disabled}
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={showMenu}
        aria-controls={showMenu ? menuId : undefined}
        aria-activedescendant={safeHighlightIdx >= 0 ? `${menuId}-opt-${safeHighlightIdx}` : undefined}
        className={[
          'w-full h-[var(--admin-field-h,36px)] pl-8 pr-3 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] bg-[var(--card-surface)] border border-[var(--border)] rounded-lg text-[var(--text-strong)]',
          'placeholder:text-[var(--text-muted)]',
          'focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15',
          'transition-colors disabled:opacity-50',
        ].join(' ')}
        autoComplete="off"
      />
      {/* Search results dropdown — combobox+listbox+option 패턴, 하이라이트는 aria-activedescendant */}
      {showMenu && (
        <div
          ref={menuRef}
          id={menuId}
          // mousedown preventDefault: 스크롤바·여백 클릭이 input blur → 메뉴 닫힘으로 이어지지 않게
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 right-0 top-[calc(var(--admin-field-h,36px)+4px)] z-20 max-h-[240px] overflow-hidden overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-dropdown)]"
        >
          {loading ? (
            <p className="px-3 py-2.5 text-[length:var(--font-size-label)] text-[var(--text-muted)]">검색 중…</p>
          ) : menuEntries.length === 0 ? (
            <p className="px-3 py-2.5 text-[length:var(--font-size-label)] text-[var(--text-muted)]">{emptyText}</p>
          ) : (
            <div role="listbox" id={`${menuId}-list`} aria-label={`${placeholder} 결과`}>
              {menuEntries.map((entry, idx) => {
                const key = entry.kind === 'clear' ? '__clear__' : entry.item.id || entry.item.label;
                const highlighted = safeHighlightIdx === idx;
                if (entry.kind === 'clear') {
                  return (
                    <button
                      key={key}
                      type="button"
                      role="option"
                      id={`${menuId}-opt-${idx}`}
                      aria-selected={highlighted}
                      tabIndex={-1}
                      onClick={() => commitEntry(entry)}
                      className={[
                        'flex min-h-[36px] w-full items-center border-b border-[var(--border)] px-3 py-2 text-left',
                        'hover:bg-[var(--surface-soft)] transition-colors',
                        'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
                        highlighted ? 'bg-[var(--surface-soft)]' : '',
                      ].join(' ')}
                    >
                      <span className="text-[length:var(--font-size-label)] font-medium text-[var(--text-muted)]">
                        {clearLabel}
                      </span>
                    </button>
                  );
                }
                const { item } = entry;
                return (
                  <button
                    key={key}
                    type="button"
                    role="option"
                    id={`${menuId}-opt-${idx}`}
                    aria-selected={highlighted}
                    aria-disabled={item.disabled || undefined}
                    // 네이티브 disabled도 함께 건다 — aria-disabled만으론 보조기기·이벤트
                    // 시스템에 따라 "실제로는 클릭 가능한 버튼"으로 인식될 수 있다. 가상
                    // 하이라이트는 DOM focus가 아니라 CSS 클래스로만 표시하므로(위 주석 참고)
                    // disabled 버튼이어도 화살표 키 하이라이트 표시에는 영향이 없다.
                    disabled={item.disabled}
                    tabIndex={-1}
                    onClick={() => commitEntry(entry)}
                    className={[
                      'flex min-h-[36px] w-full flex-col items-start px-3 py-2 text-left transition-colors',
                      item.disabled ? 'cursor-not-allowed opacity-60' : 'hover:bg-[var(--blue50)]',
                      // disabled 항목도 화살표 키로 하이라이트될 수 있다 — 선택은 막되(no-op),
                      // 지금 어디에 있는지는 키보드 사용자에게도 보여야 한다.
                      highlighted ? 'bg-[var(--blue50)]' : '',
                      'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
                    ].join(' ')}
                  >
                    <span
                      className={`text-[length:var(--font-size-label)] font-semibold ${item.disabled ? 'text-[var(--text-muted)]' : 'text-[var(--text-strong)]'}`}
                    >
                      {item.label}
                    </span>
                    {item.description && (
                      <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{item.description}</span>
                    )}
                    {item.disabled && item.disabledReason && (
                      <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{item.disabledReason}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
