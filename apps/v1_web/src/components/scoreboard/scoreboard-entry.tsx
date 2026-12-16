'use client';

import { useQuery } from '@tanstack/react-query';
import { Check, ChevronRight, Copy, ExternalLink, Tv } from 'lucide-react';
import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { Button } from '@/components/v1-ui/button';
import { AlertBanner } from '@/components/v1-ui/primitives';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import { isBracketPublished } from '@/lib/bracket-visibility';
import { isLeagueFixtureCancelled } from '@/lib/competition-status';
import { extractErrorMessage } from '@/lib/error-message';
import { toKstDateString } from '@/lib/kst-calendar';
import {
  DEFAULT_SCOREBOARD_OPTIONS,
  scoreboardHref,
  type ScoreboardDisplayOptions,
  type ScoreboardMode,
  type ScoreboardOptionKey,
  type ScoreboardTheme,
} from '@/lib/scoreboard-route';
import type { V1TournamentDetail } from '@/types/api';
import { SCOREBOARD_OPTION_META } from './scoreboard-constants';
import styles from './scoreboard-entry.module.css';
import {
  activeEntries,
  availableScoreboardOptions,
  buildFieldList,
  isFieldPageTarget,
  kstDateOf,
  maskDisabledOptionsForHref,
  nextMatch,
  scoreboardKindOf,
  todayEntries,
  type ScoreboardScopeDetail,
} from './scoreboard-model';
import { fetchScheduleAllPages } from './use-scoreboard-data';

const FIELDS_FAILED = '구장을 불러오지 못했어요. 한 구장 화면은 잠시 뒤에 다시 골라 주세요';
const COPY_FAILED = '주소를 복사하지 못했어요. 주소를 길게 눌러 복사해 주세요';

/** 상세 화면이 입구를 보일지. 취소 경기는 어느 쪽에서도 세지 않는다. */
export function shouldShowScoreboardEntry(tournament: V1TournamentDetail): boolean {
  if (tournament.status !== 'in_progress' && tournament.status !== 'closed') return false;
  if (scoreboardKindOf(tournament) === 'league') {
    return tournament.leagueFixtures.some((fixture) => !isLeagueFixtureCancelled(fixture));
  }
  return (
    isBracketPublished(tournament.bracketPublishedAt, tournament.bracketPublishScheduledAt) &&
    tournament.fixtures.some((fixture) => fixture.scheduledAt !== null && fixture.liveStatus !== 'cancelled')
  );
}

function fieldNames(entries: readonly PublicScheduleEntry[]): string[] {
  return [...new Set(buildFieldList(entries).filter(isFieldPageTarget).map((field) => field.name))];
}

/** 한 구장 화면에서 고를 구장 이름 — 오늘 경기의 구장, 오늘 구장이 없으면 가장 가까운 다음 경기일의 구장. */
export function entryFieldOptions(entries: readonly PublicScheduleEntry[], nowMs: number): string[] {
  const active = activeEntries(entries);
  const today = fieldNames(todayEntries(active, toKstDateString(new Date(nowMs))));
  if (today.length > 0) return today;

  const withField = active.filter((entry) => entry.fieldId !== null);
  const next = nextMatch(withField, nowMs);
  const nextDay = next === null ? null : kstDateOf(next);
  if (nextDay === null) return [];
  return fieldNames(withField.filter((entry) => kstDateOf(entry) === nextDay));
}

/** 주소 칸에 보이는 `?mode=a&field=B구장` — 구장 이름을 퍼센트 부호 대신 글자 그대로 보인다. 복사·열기는 부호화된 `href` 를 쓴다. */
function readableQuery(query: string): string {
  const pairs = [...new URLSearchParams(query).entries()].map(([name, value]) => `${name}=${value}`);
  return pairs.length === 0 ? '' : `?${pairs.join('&')}`;
}

const MODES: readonly { mode: ScoreboardMode; title: string; hint: string }[] = [
  { mode: 'c', title: '진행판', hint: '지금 경기 · 순위 · 다음 일정' },
  { mode: 'a', title: '한 구장 크게', hint: '구장마다 TV가 있을 때' },
  { mode: 'b', title: '구장 전체', hint: '모든 구장을 한 화면에' },
  { mode: 'auto', title: '자동', hint: '세 화면을 돌아가며' },
];

const THEME_ITEMS: { id: ScoreboardTheme; label: string }[] = [
  { id: 'dark', label: '다크(기본)' },
  { id: 'light', label: '라이트' },
];

function isTheme(id: string): id is ScoreboardTheme {
  return THEME_ITEMS.some((item) => item.id === id);
}

function ScoreboardEntrySheet({
  tournamentId,
  tournament,
  defaultField = null,
  onClose,
}: {
  tournamentId: string;
  tournament?: ScoreboardScopeDetail | null;
  defaultField?: string | null;
  onClose: () => void;
}) {
  const groupName = useId();
  const fieldId = useId();
  const [mode, setMode] = useState<ScoreboardMode>('c');
  const [theme, setTheme] = useState<ScoreboardTheme>('dark');
  const [options, setOptions] = useState<ScoreboardDisplayOptions>(DEFAULT_SCOREBOARD_OPTIONS);
  const [pickedField, setPickedField] = useState<string | null>(defaultField);
  const [copy, setCopy] = useState<{ address: string; ok: boolean } | null>(null);
  const { v1Get } = useV1DataSource();

  function toggleOption(key: ScoreboardOptionKey) {
    if (!availableOptionKeys.includes(key)) return;
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  // 창이 떠 있는 동안에만 받는다 — 열 때마다 그날 기준으로 다시 고른다.
  const scheduleQuery = useQuery({
    queryKey: ['scoreboard', 'entry-fields', tournamentId],
    queryFn: async () => {
      const schedule = await fetchScheduleAllPages(v1Get, tournamentId);
      return {
        fieldOptions: entryFieldOptions(schedule.entries, Date.now()),
        standings: schedule.standings,
        entries: schedule.entries,
      };
    },
    retry: false,
    // 오프라인이면 기본 설정은 요청을 멈춰 두어 창이 불러오는 중에서 끝나지 않는다 — 실패로 끝나 안내가 뜨게 한다.
    networkMode: 'always',
  });
  const detailQuery = useQuery({
    queryKey: ['scoreboard', 'entry-detail', tournamentId],
    queryFn: () => v1Get<V1TournamentDetail>(`/tournaments/${encodeURIComponent(tournamentId)}`),
    enabled: tournament == null,
    retry: false,
    networkMode: 'always',
  });
  const resolvedDetail = tournament ?? detailQuery.data ?? null;
  const availableOptionKeys = availableScoreboardOptions({
    detail: resolvedDetail,
    standings: scheduleQuery.data?.standings,
    entries: scheduleQuery.data?.entries,
  });
  const availableOptionMeta = SCOREBOARD_OPTION_META.filter((item) => availableOptionKeys.includes(item.key));

  const optionsList = scheduleQuery.data?.fieldOptions;
  const fieldsState = optionsList === undefined ? (scheduleQuery.isError ? 'failed' : 'loading') : optionsList.length === 0 ? 'empty' : 'ready';
  const field = optionsList !== undefined && pickedField !== null && optionsList.includes(pickedField) ? pickedField : (optionsList?.[0] ?? null);

  const href = scoreboardHref(tournamentId, {
    mode,
    field: mode === 'a' ? field : null,
    theme,
    options: maskDisabledOptionsForHref(options, availableOptionKeys),
  });
  const address = `${window.location.origin}${href}`;
  const queryStart = href.indexOf('?');
  const addressPath = `${window.location.origin}${queryStart === -1 ? href : href.slice(0, queryStart)}`;
  const addressQuery = queryStart === -1 ? '' : readableQuery(href.slice(queryStart));

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopy({ address, ok: true });
    } catch {
      setCopy({ address, ok: false });
    }
  }
  // 고른 것이 바뀌어 주소가 달라지면 앞 주소의 복사 안내는 걷힌다.
  const copyNotice = copy !== null && copy.address === address ? copy : null;

  return createPortal(
    <BottomSheet open onClose={onClose} title="전체 화면 보기">
      <div className={styles.sheet}>
        <p className={`tm-text-body ${styles.lead}`}>TV·모니터에 띄울 화면을 골라요. 고른 대로 주소가 만들어져요.</p>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>화면</legend>
          <div className={styles.modes}>
            {MODES.map((item) => (
              <label key={item.mode} className={styles.mode}>
                <input
                  type="radio"
                  className={styles.modeInput}
                  name={groupName}
                  value={item.mode}
                  checked={mode === item.mode}
                  disabled={item.mode === 'a' && fieldsState !== 'ready'}
                  onChange={() => setMode(item.mode)}
                />
                <span className={styles.modeBody}>
                  <span className={styles.modeHead}>
                    <span className={styles.modeTitle}>{item.title}</span>
                    {mode === item.mode ? <Check size={16} strokeWidth={2.5} aria-hidden="true" className={styles.modeCheck} /> : null}
                  </span>
                  <span className={styles.modeHint}>{item.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className={styles.pair}>
          <div className={styles.field}>
            <label htmlFor={fieldId} className={styles.groupLabel}>구장</label>
            <select
              id={fieldId}
              className="tm-input tm-input-select"
              value={field ?? ''}
              disabled={mode !== 'a' || fieldsState !== 'ready'}
              onChange={(event) => setPickedField(event.target.value)}
            >
              {fieldsState === 'ready' && optionsList !== undefined ? (
                optionsList.map((name) => <option key={name} value={name}>{name}</option>)
              ) : (
                <option value="">
                  {fieldsState === 'loading' ? '불러오는 중이에요' : fieldsState === 'failed' ? '불러오지 못했어요' : '구장이 없어요'}
                </option>
              )}
            </select>
          </div>
          <div className={styles.field}>
            <span className={styles.groupLabel}>화면색</span>
            <SegmentedTabs
              role="radiogroup"
              ariaLabel="화면색"
              items={THEME_ITEMS}
              activeId={theme}
              onSelect={(id) => {
                if (isTheme(id)) setTheme(id);
              }}
            />
          </div>
        </div>

        {availableOptionMeta.length > 0 ? (
          <fieldset className={styles.group}>
            <legend className={styles.legend}>표시 항목</legend>
            <div className={styles.optionChips}>
              {availableOptionMeta.map((item) => {
                const checked = options[item.key];
                return (
                  <label key={item.key} className={styles.optionChip} data-checked={checked ? 'true' : 'false'}>
                    <input
                      type="checkbox"
                      className={styles.optionInput}
                      checked={checked}
                      onChange={() => toggleOption(item.key)}
                    />
                    {checked ? <Check size={14} strokeWidth={2.5} aria-hidden="true" /> : null}
                    <span>{item.label}</span>
                  </label>
                );
              })}
            </div>
            <p className={`tm-text-caption ${styles.notice}`}>이 대회에서 공개하는 항목만 고를 수 있어요</p>
          </fieldset>
        ) : (
          <p role="status" className={`tm-text-caption ${styles.notice}`}>
            운영자가 추가 표시 항목을 꺼 두었어요. 기본 점수판만 표시돼요.
          </p>
        )}

        {fieldsState === 'loading' ? <p role="status" className={`tm-text-caption ${styles.notice}`}>구장을 불러오는 중이에요</p> : null}
        {fieldsState === 'failed' ? <AlertBanner tone="warning" message={extractErrorMessage(scheduleQuery.error, FIELDS_FAILED)} /> : null}
        {fieldsState === 'empty' ? (
          <p role="status" className={`tm-text-caption ${styles.notice}`}>오늘이나 다음 경기일에 쓰는 구장이 없어요. 경기에 구장이 정해지면 한 구장 화면을 고를 수 있어요</p>
        ) : null}

        <p className={styles.address}>
          {addressPath}
          <span className={styles.addressQuery}>{addressQuery}</span>
        </p>
        {copyNotice !== null ? (
          copyNotice.ok ? (
            <p role="status" className={`tm-text-caption ${styles.notice}`}>주소를 복사했어요</p>
          ) : (
            <AlertBanner tone="warning" message={COPY_FAILED} />
          )
        ) : null}

        <div className={styles.actions}>
          <Button type="button" variant="neutral" block onClick={() => void copyAddress()}>
            <Copy size={16} aria-hidden="true" /> 주소 복사
          </Button>
          <a className="tm-btn tm-btn-md tm-btn-primary tm-btn-block" href={href} target="_blank" rel="noopener">
            새 창으로 열기 <ExternalLink size={16} aria-hidden="true" />
          </a>
        </div>
      </div>
    </BottomSheet>,
    document.body,
  );
}

/** 공개 대회·리그 상세의 「전체 화면 보기」 줄. 누르면 화면·구장·화면색을 고르는 창이 열린다. */
export function ScoreboardEntry({
  tournament,
}: {
  tournament: V1TournamentDetail & Pick<ScoreboardScopeDetail, 'scoreboardDisplayOptions'>;
}) {
  const [open, setOpen] = useState(false);
  if (!shouldShowScoreboardEntry(tournament)) return null;

  return (
    <>
      <button type="button" className={styles.trigger} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Tv size={20} aria-hidden="true" className={styles.triggerIcon} />
        <span className={styles.triggerLabel}>
          전체 화면 보기
          <ChevronRight size={16} aria-hidden="true" />
        </span>
        <span className={styles.triggerHint}>TV 화면 고르기</span>
      </button>
      {open ? <ScoreboardEntrySheet tournamentId={tournament.id} tournament={tournament} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export interface ScoreboardEntryButtonProps {
  tournamentId: string;
  tournament?: ScoreboardScopeDetail | null;
  defaultField?: string | null;
  label?: string;
  variant?: 'default' | 'compact';
  className?: string;
  iconSize?: number;
}

const ENTRY_BUTTON_VARIANT = {
  default:
    'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
  compact:
    'inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)] px-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
} as const;

/** 관리자·운영 보드·공개 경기 화면 머리말용 「전체 화면 보기」 버튼. 클릭 시 TV·전광판 설정 시트를 연다. */
export function ScoreboardEntryButton({
  tournamentId,
  tournament,
  defaultField = null,
  label = '전체 화면 보기',
  variant = 'default',
  className,
  iconSize,
}: ScoreboardEntryButtonProps) {
  const [open, setOpen] = useState(false);
  const resolvedIconSize = iconSize ?? (variant === 'compact' ? 14 : 15);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={className ?? ENTRY_BUTTON_VARIANT[variant]}
      >
        <Tv size={resolvedIconSize} aria-hidden="true" />
        {label}
      </button>
      {open ? (
        <ScoreboardEntrySheet
          tournamentId={tournamentId}
          tournament={tournament}
          defaultField={defaultField}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
