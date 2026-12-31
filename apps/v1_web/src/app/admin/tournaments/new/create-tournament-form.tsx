'use client';

import { useEffect, useId, useReducer, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check, ChevronDown, Info } from 'lucide-react';
import { AdminButton, AdminPageHeader } from '@/components/admin';
import { deciderFieldId } from '@/components/admin/match-decider-fields';
import { MatchRulesPanel, useMatchRules } from '@/components/admin/match-rules-panel';
import { PrizeBreakdownEditor } from '@/components/admin/tournaments/prize-breakdown-editor';
import { TournamentDatetimeField } from '@/components/admin/tournaments/tournament-datetime-field';
import {
  GENDER_CHOICE_OPTIONS,
  TournamentGenderChoiceField,
} from '@/components/admin/tournaments/tournament-gender-choice-field';
import { AlertBanner } from '@/components/v1-ui/primitives';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1MasterSports } from '@/hooks/use-v1-api';
import { useSaveTournamentPeriodSettings, type TournamentPeriodSettingsResponse } from '@/hooks/use-tournament-period-settings';
import { v1Get } from '@/lib/api-client';
import { deciderError, deciderFormOf, deciderPayloadOf, deciderSummaryText } from '@/lib/match-decider';
import { tournamentInfoHref } from '../[id]/info-sections';
import { useV1CreateTournament, useV1LineupSizeOptions } from '@/hooks/admin/use-v1-admin-tournaments';
import { formatAdminKstDateTimeShort, formatAmountNumber } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { TOURNAMENT_TITLE_MAX_LENGTH } from '@/lib/tournament-limits';
import { CreateBottomBar } from './create-bottom-bar';
import {
  CREATE_FORMAT_OPTIONS,
  DEFAULT_GENDER_CATEGORY,
  PRIZE_SUMMARY_MAX_LENGTH,
  SERVER_DEFAULT_MAX_PLAYERS,
  TEAM_COUNT_MIN,
  buildCreatePayload,
  createFormReducer,
  describeFormatOutcome,
  initialCreateFormState,
  maxTeamsForFormat,
  registrationDeadlineHint,
  stagePlanForTeamCount,
  summarizeBarStatus,
  validateCreateForm,
  type CreateErrorField,
  type CreateFormAction,
  type CreateFormErrors,
  type CreateFormState,
  type CreateFormatChoice,
} from './create-form-model';
import { CreateTeamCountField } from './create-team-count-field';

const LABEL_CLASS = 'text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]';
const CHIP_BASE =
  'relative flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-4 text-[length:var(--font-size-body-sm)] transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue-500';
const CHIP_SELECTED = 'border-[var(--blue500)] bg-[var(--blue50)]/45 font-bold text-[var(--blue700)]';
const CHIP_IDLE = 'border-[var(--list-row-border)] font-medium text-[var(--text-body)] hover:bg-[var(--surface-soft)]';

const GENDER_QUOTA_ROWS = [
  { label: '남성', min: 'genderMinMale', max: 'genderMaxMale', minId: 'create-gender-min-male', maxId: 'create-gender-max-male' },
  { label: '여성', min: 'genderMinFemale', max: 'genderMaxFemale', minId: 'create-gender-min-female', maxId: 'create-gender-max-female' },
] as const;

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

function RequiredMark() {
  return (
    <>
      <span aria-hidden="true" className="ml-0.5 text-[var(--red700)]">*</span>
      <span className="sr-only"> (필수)</span>
    </>
  );
}

function FieldError({ id, focusId, message }: { id: string; focusId: string; message?: string }) {
  if (!message) return null;
  return (
    <p
      id={id}
      role="alert"
      data-error-focus={focusId}
      className="flex items-center gap-1 text-[length:var(--font-size-caption)] text-[var(--red700)]"
    >
      <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
      {message}
    </p>
  );
}

function ChoiceChip({
  id,
  name,
  label,
  checked,
  disabled,
  onSelect,
}: {
  id?: string;
  name: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <label className={[CHIP_BASE, checked ? CHIP_SELECTED : CHIP_IDLE, disabled ? 'cursor-not-allowed opacity-60' : ''].join(' ')}>
      <input
        id={id}
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="sr-only"
      />
      {checked ? <Check size={14} aria-hidden="true" /> : null}
      {label}
    </label>
  );
}

function ProgressSteps() {
  const steps = ['필수 정보', '초안에서 나머지 채우기', '접수 시작'];
  return (
    <ol aria-label="대회 만들기 진행" className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {steps.map((step, index) => {
        const current = index === 0;
        return (
          <li
            key={step}
            aria-current={current ? 'step' : undefined}
            className={[
              'flex items-center gap-1.5 text-[length:var(--font-size-caption)]',
              current ? 'font-bold text-[var(--blue700)]' : 'text-[var(--text-caption)]',
            ].join(' ')}
          >
            <span
              aria-hidden="true"
              className={[
                'grid h-5 w-5 shrink-0 place-items-center rounded-full text-[length:var(--font-size-micro)] font-bold',
                current ? 'bg-[var(--blue500)] text-[var(--static-white)]' : 'bg-[var(--grey100)] text-[var(--text-caption)]',
              ].join(' ')}
            >
              {index + 1}
            </span>
            {step}
            {index < steps.length - 1 ? <span aria-hidden="true" className="ml-1 text-[var(--text-caption)]">›</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

function formatGenderSummary(state: CreateFormState): string {
  const baseLabel = GENDER_CHOICE_OPTIONS.find(([value]) => value === state.genderCategory)?.[1] ?? '구분 없음';
  if (state.genderCategory !== 'mixed') return baseLabel;

  const formatBound = (label: string, min: string, max: string): string | null => {
    const trimmedMin = min.trim();
    const trimmedMax = max.trim();
    if (!trimmedMin && !trimmedMax) return null;
    if (trimmedMin && trimmedMax) return `${label} ${trimmedMin}~${trimmedMax}명`;
    if (trimmedMin) return `${label} ${trimmedMin}명+`;
    return `${label} ~${trimmedMax}명`;
  };

  const parts = [
    formatBound('남', state.genderMinMale, state.genderMaxMale),
    formatBound('여', state.genderMinFemale, state.genderMaxFemale),
  ].filter((part): part is string => part !== null);

  return parts.length > 0 ? `${baseLabel} (${parts.join(', ')})` : `${baseLabel} (인원 제한 없음)`;
}

export function CreateTournamentForm({ initialFormat }: { initialFormat: CreateFormatChoice }) {
  const router = useRouter();
  const canWrite = useAdminCanWrite();
  const [state, dispatch] = useReducer(createFormReducer, initialFormat, initialCreateFormState);
  const [errors, setErrors] = useState<CreateFormErrors>({});
  // 요청을 보낸 뒤 오류가 나기 전까지, 성공해 이동하는 동안도 true — 같은 대회를 두 번 만들지 않는다.
  const [pending, setPending] = useState(false);
  // 서버가 거절한 이유. 사라지는 알림이 아니라 다음 제출이나 입력 수정 전까지 폼 안에 남긴다.
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [prizeOpen, setPrizeOpen] = useState(false);
  const [decider, setDecider] = useState(() => deciderFormOf());
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesTried, setRulesTried] = useState(false);
  const [periodOverride, setPeriodOverride] = useState<{ sportId: string; minutes: string[] } | null>(null);
  const [deciderTried, setDeciderTried] = useState(false);
  // 대회는 만들었는데 연장·승부차기만 저장하지 못한 경우 — 같은 대회를 또 만들지 않게 버튼을 잠근다.
  const [deciderFailedId, setDeciderFailedId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submitErrorRef = useRef<HTMLDivElement>(null);
  const focusFirstErrorRef = useRef(false);
  const sportGroupName = useId();
  const formatGroupName = useId();
  const prizePanelId = useId();
  const sports = useV1MasterSports();
  const createTournament = useV1CreateTournament();
  const savePeriods = useSaveTournamentPeriodSettings();
  const { data: lineupSizeOptions } = useV1LineupSizeOptions(state.sportId || null);
  // 경기 시간이 있는 종목의 토너먼트가 있는 방식에서만 의미가 있다.
  const showDecider = Boolean(lineupSizeOptions?.supported) && state.format !== 'league';
  const deciderChanged = showDecider && deciderSummaryText(deciderPayloadOf(decider, false), false) !== deciderSummaryText(deciderPayloadOf(deciderFormOf(), false), false);
  const deciderIssue = showDecider ? deciderError(decider, false) : null;
  const rules = useMatchRules(lineupSizeOptions, state.sportId);
  const defaultPeriodMinutes = (lineupSizeOptions?.defaultPeriods ?? []).map((period) => String(period.durationMinutes));
  const periodMinutes = periodOverride?.sportId === state.sportId ? periodOverride.minutes : defaultPeriodMinutes;
  const periodsChanged = periodMinutes.join() !== defaultPeriodMinutes.join();
  const periodsInvalid = periodMinutes.some((value) => !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 240);
  const deadlineHint = registrationDeadlineHint(state);
  const locked = pending || !canWrite;
  const isPrizeOpen = prizeOpen || Boolean(errors.prizePool);
  const hasUnsavedChanges = Boolean(
    state.title.trim() ||
      state.scheduledAt ||
      state.sportId ||
      state.prizePool.trim() ||
      state.prizeSummary.trim() ||
      state.prizeRows.some((row) => row.label.trim() || row.value.trim()),
  );

  useEffect(() => {
    if (!hasUnsavedChanges || pending) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges, pending]);

  useEffect(() => {
    if (!focusFirstErrorRef.current) return;
    focusFirstErrorRef.current = false;
    // 오류 문구가 data-error-focus 로 가리키는 입력으로 간다 — DOM 순서상 첫 오류가 가장 위 칸이다.
    const alert = formRef.current?.querySelector<HTMLElement>('[role="alert"][data-error-focus]');
    if (!alert) return;
    const control = document.getElementById(alert.dataset.errorFocus ?? '');
    (control ?? alert).scrollIntoView({ block: 'center', behavior: scrollBehavior() });
    control?.focus({ preventScroll: true });
  }, [errors]);

  useEffect(() => {
    if (submitError) submitErrorRef.current?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
  }, [submitError]);

  const update = (action: CreateFormAction) => {
    dispatch(action);
    setSubmitError(null);
  };

  const clearErrors = (...fields: CreateErrorField[]) => {
    setErrors((current) => {
      if (!fields.some((field) => field in current)) return current;
      const next = { ...current };
      for (const field of fields) delete next[field];
      return next;
    });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || !canWrite || deciderFailedId) return;
    const found = validateCreateForm(state);
    if (Object.keys(found).length > 0) {
      focusFirstErrorRef.current = true;
      setErrors(found);
      return;
    }
    if (deciderIssue) {
      setDeciderTried(true);
      setRulesOpen(true);
      requestAnimationFrame(() => document.getElementById(deciderFieldId(deciderIssue.field))?.focus());
      return;
    }
    if (periodsInvalid || rules.error) {
      setRulesTried(true);
      setRulesOpen(true);
      return;
    }
    setSubmitError(null);
    setPending(true);
    createTournament.mutate({ ...buildCreatePayload(state), ...rules.payload }, {
      onSuccess: async (tournament) => {
        if (deciderChanged || periodsChanged) {
          // 생성 API 는 경기 설정을 받지 않는다 — 만든 뒤 설정 버전을 읽어 같은 경기 시간에 얹어 저장한다.
          try {
            const current = await v1Get<TournamentPeriodSettingsResponse>(`/admin/tournaments/${tournament.id}/periods`);
            if (!current.expectedVersion || !current.periods) {
              throw Object.assign(new Error('missing period settings'), { displayableMessage: false });
            }
            await savePeriods.mutateAsync({
              tournamentId: tournament.id,
              expectedVersion: current.expectedVersion,
              periods: periodsChanged
                ? periodMinutes.map((value) => ({ durationMinutes: Number(value) }))
                : current.periods.map((period) => ({ durationMinutes: period.durationMinutes })),
              ...(deciderChanged ? { decider: deciderPayloadOf(decider, false) } : {}),
            });
          } catch (error) {
            setDeciderFailedId(tournament.id);
            setPending(false);
            setSubmitError(
              extractOperatorErrorMessage(error, '대회는 만들었지만 경기 시간·연장 설정을 저장하지 못했어요. 대회 경기 규칙에서 다시 저장해 주세요.'),
            );
            return;
          }
        }
        router.push(`/admin/tournaments/${tournament.id}/overview?created=1`);
      },
      onError: (error) => {
        setPending(false);
        setSubmitError(extractOperatorErrorMessage(error, '대회를 만들지 못했어요. 잠시 후 다시 시도해 주세요.'));
      },
    });
  };

  const setQuota = (field: 'genderMinMale' | 'genderMaxMale' | 'genderMinFemale' | 'genderMaxFemale', value: string) => {
    update({ type: 'set-field', field, value });
    clearErrors(field, 'genderQuota');
  };

  const selectedSportName = sports.data?.find((sport) => sport.id === state.sportId)?.name;
  const selectedFormat =
    CREATE_FORMAT_OPTIONS.find((option) => option.value === state.format) ?? CREATE_FORMAT_OPTIONS[0];
  const parsedTeamCount = state.teamCount === '' ? null : Number(state.teamCount);
  const formatOutcome = parsedTeamCount !== null ? describeFormatOutcome(state.format, parsedTeamCount) : '';
  const stagedPreviewPools =
    state.format === 'staged' &&
    parsedTeamCount !== null &&
    Number.isInteger(parsedTeamCount) &&
    parsedTeamCount >= TEAM_COUNT_MIN &&
    parsedTeamCount <= maxTeamsForFormat('staged')
      ? stagePlanForTeamCount(parsedTeamCount).stages[0].pools
      : null;
  const filledPrizeRowCount = state.prizeRows.filter((row) => row.label.trim()).length;
  const parsedPrizePool = state.prizePool.trim() ? Number(state.prizePool.trim()) : null;
  const validPrizePool =
    parsedPrizePool !== null && Number.isInteger(parsedPrizePool) && parsedPrizePool > 0
      ? parsedPrizePool
      : null;
  const prizeFilledParts = [
    validPrizePool !== null ? `총상금 ${formatAmountNumber(validPrizePool)}원` : null,
    filledPrizeRowCount > 0 ? `시상 ${filledPrizeRowCount}개 항목` : null,
    state.prizeSummary.trim() ? '요약 입력됨' : null,
  ].filter((part): part is string => part !== null);
  const prizeSectionHint =
    prizeFilledParts.length > 0
      ? prizeFilledParts.join(' · ')
      : '모집 단계에서 상금을 바로 보여주고 싶을 때 채워요';
  const prizeRailSummary = state.prizeSummary.trim()
    ? state.prizeSummary.trim()
    : validPrizePool !== null
      ? `총상금 ${formatAmountNumber(validPrizePool)}원`
      : filledPrizeRowCount > 0
        ? `시상 ${filledPrizeRowCount}개 항목`
        : null;

  return (
    <div className="mx-auto max-w-6xl">
      <AdminPageHeader
        title="새 대회 만들기"
        back={{ fallbackHref: '/admin/tournaments', label: '대회 목록으로' }}
      />
      <ProgressSteps />

      {!canWrite ? (
        <div className="mt-4">
          <AlertBanner tone="warning" message="조회 권한으로 접속했어요. 대회를 만들려면 쓰기 권한이 필요해요." />
        </div>
      ) : null}

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        aria-label="대회 필수 정보"
        className="mt-5 pb-28 [&_button]:scroll-mb-28 [&_input]:scroll-mb-28 [&_textarea]:scroll-mb-28"
      >
        <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_320px] xl:items-start xl:gap-6">
        <div className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] grid gap-6 px-4 py-5 sm:px-7 sm:py-7">
          <div className="grid gap-2">
            <p id="create-sport-label" className={LABEL_CLASS}>
              종목
              <RequiredMark />
            </p>
            {sports.data ? (
              <div
                role="radiogroup"
                aria-labelledby="create-sport-label"
                aria-required="true"
                aria-invalid={Boolean(errors.sportId)}
                aria-describedby={errors.sportId ? 'create-sport-error' : undefined}
                className="flex flex-wrap gap-2"
              >
                {sports.data.map((sport, index) => (
                  <ChoiceChip
                    key={sport.id}
                    id={index === 0 ? 'create-sport' : undefined}
                    name={sportGroupName}
                    label={sport.name}
                    checked={state.sportId === sport.id}
                    disabled={locked}
                    onSelect={() => {
                      update({ type: 'set-field', field: 'sportId', value: sport.id });
                      clearErrors('sportId');
                    }}
                  />
                ))}
              </div>
            ) : sports.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 text-[length:var(--font-size-label)] text-[var(--red700)]">
                종목을 불러오지 못했어요.
                <AdminButton size="sm" variant="secondary" onClick={() => void sports.refetch()}>
                  다시 불러오기
                </AdminButton>
              </div>
            ) : (
              <p role="status" className="text-[length:var(--font-size-label)] text-[var(--text-caption)]">종목을 불러오고 있어요.</p>
            )}
            <FieldError id="create-sport-error" focusId="create-sport" message={errors.sportId} />
          </div>

          <div className="grid gap-2">
            <label htmlFor="create-title" className={LABEL_CLASS}>
              대회명
              <RequiredMark />
            </label>
            <input
              id="create-title"
              value={state.title}
              onChange={(event) => {
                update({ type: 'set-field', field: 'title', value: event.target.value });
                clearErrors('title');
              }}
              disabled={locked}
              maxLength={TOURNAMENT_TITLE_MAX_LENGTH}
              autoComplete="off"
              placeholder="예: 2026 서울 풋살 오픈"
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? 'create-title-error' : undefined}
              className="tm-input h-[44px] min-h-[44px]"
            />
            <FieldError id="create-title-error" focusId="create-title" message={errors.title} />
          </div>

          <div className="grid gap-2">
            <p id="create-format-label" className={LABEL_CLASS}>
              진행 방식
              <RequiredMark />
            </p>
            <div role="radiogroup" aria-labelledby="create-format-label" className="grid gap-2 sm:grid-cols-2">
              {CREATE_FORMAT_OPTIONS.map((option, index) => {
                const checked = state.format === option.value;
                const titleId = `create-format-${option.value}-title`;
                const descriptionId = `create-format-${option.value}-description`;
                const isLastOdd = CREATE_FORMAT_OPTIONS.length % 2 === 1 && index === CREATE_FORMAT_OPTIONS.length - 1;
                return (
                  <label
                    key={option.value}
                    className={[
                      'relative flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue-500',
                      checked ? 'border-[var(--blue500)] bg-[var(--blue50)]/45' : 'border-[var(--list-row-border)] hover:bg-[var(--surface-soft)]',
                      locked ? 'cursor-not-allowed opacity-60' : '',
                      isLastOdd ? 'sm:col-span-2' : '',
                    ].join(' ')}
                  >
                    <input
                      type="radio"
                      name={formatGroupName}
                      checked={checked}
                      disabled={locked}
                      onChange={() => update({ type: 'set-format', value: option.value })}
                      aria-labelledby={titleId}
                      aria-describedby={descriptionId}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={[
                        'mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border',
                        checked ? 'border-[var(--blue500)]' : 'border-[var(--border-strong)]',
                      ].join(' ')}
                    >
                      {checked ? <span className="h-2.5 w-2.5 rounded-full bg-[var(--blue500)]" /> : null}
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span id={titleId} className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                          {option.label}
                        </span>
                        <span className="inline-flex rounded-md bg-[var(--surface-soft)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
                          {option.flow}
                        </span>
                      </span>
                      <span id={descriptionId} className="mt-0.5 block text-[length:var(--font-size-caption)] text-[var(--text-caption)]">
                        {option.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              생성 후 대진표 화면에서도 언제든 방식과 팀 수·단계를 자유롭게 바꿀 수 있어요.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <TournamentDatetimeField
              id="create-scheduled-at"
              label="대회 시작"
              value={state.scheduledAt}
              onChange={(value) => {
                update({ type: 'set-scheduled-at', value });
                clearErrors('scheduledAt', 'registrationDeadlineAt');
              }}
              required
              disabled={locked}
              error={errors.scheduledAt}
            />
            <TournamentDatetimeField
              id="create-registration-deadline-at"
              label="신청 마감"
              value={state.registrationDeadlineAt}
              onChange={(value) => {
                update({ type: 'set-registration-deadline', value });
                clearErrors('registrationDeadlineAt');
              }}
              required
              disabled={locked}
              hint={deadlineHint?.text}
              hintTone={deadlineHint?.tone === 'warning' ? 'warning' : 'default'}
              error={errors.registrationDeadlineAt}
            />
          </div>

          <CreateTeamCountField
            value={state.teamCount}
            format={state.format}
            error={errors.teamCount}
            disabled={locked}
            onStep={(delta) => {
              update({ type: 'step-team-count', delta });
              clearErrors('teamCount');
            }}
            onChange={(value) => {
              update({ type: 'set-field', field: 'teamCount', value });
              clearErrors('teamCount');
            }}
          />

          <TournamentGenderChoiceField
            value={state.genderCategory}
            defaultValue={DEFAULT_GENDER_CATEGORY}
            disabled={locked}
            onChange={(value) => {
              update({ type: 'set-gender', value });
              clearErrors('genderMinMale', 'genderMaxMale', 'genderMinFemale', 'genderMaxFemale', 'genderQuota');
            }}
          >
            {state.genderCategory === 'mixed' ? (
              <GenderQuotaGroup state={state} errors={errors} disabled={locked} onChange={setQuota} />
            ) : null}
          </TournamentGenderChoiceField>

          {lineupSizeOptions?.supported ? (
            <div className="border-t border-[var(--list-row-border)] pt-5">
              <MatchRulesPanel
                windowRules
                options={lineupSizeOptions}
                rules={rules}
                idPrefix="create"
                periodMinutes={periodMinutes}
                onPeriodsChange={(next) => setPeriodOverride({ sportId: state.sportId, minutes: next })}
                decider={showDecider ? {
                  value: decider,
                  onChange: setDecider,
                  isLeague: false,
                  invalidFieldId: deciderTried && deciderIssue ? deciderFieldId(deciderIssue.field) : undefined,
                } : undefined}
                open={rulesOpen}
                onToggle={() => setRulesOpen((open) => !open)}
                disabled={locked}
              />
              {rulesTried && periodsInvalid ? (
                <p role="alert" className="mt-2 tm-text-caption text-[var(--red700)]">각 경기 시간은 1~240분 사이의 정수로 입력해 주세요.</p>
              ) : null}
            </div>
          ) : null}

          <div className="border-t border-[var(--list-row-border)] pt-5">
            <button
              type="button"
              aria-expanded={isPrizeOpen}
              aria-controls={prizePanelId}
              onClick={() => setPrizeOpen((open) => !open)}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--list-row-border)] bg-[var(--surface-soft)] px-4 py-3 text-left transition-colors hover:bg-[var(--grey100)] focus-visible:outline-2 focus-visible:outline-[var(--blue500)]"
            >
              <span className="min-w-0">
                <span className="block text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">
                  상금 · 시상 안내 (선택)
                </span>
                <span className="mt-0.5 block text-[length:var(--font-size-caption)] text-[var(--grey700)]">
                  {prizeSectionHint}
                </span>
              </span>
              <ChevronDown
                size={18}
                aria-hidden="true"
                className={`shrink-0 text-[var(--text-muted)] transition-transform ${isPrizeOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {isPrizeOpen ? (
              <div id={prizePanelId} className="mt-4 grid gap-4">
                <PrizeBreakdownEditor
                  rows={state.prizeRows}
                  onChange={(rows) => update({ type: 'set-prize-rows', rows })}
                  prizePool={state.prizePool}
                  onPrizePoolChange={(value) => {
                    update({ type: 'set-field', field: 'prizePool', value });
                    clearErrors('prizePool');
                  }}
                  disabled={locked}
                />
                <FieldError id="create-prize-pool-error" focusId="tournament-prize-pool" message={errors.prizePool} />

                <div className="grid gap-2">
                  <label htmlFor="create-prize-summary" className={LABEL_CLASS}>
                    상금과 시상 요약
                  </label>
                  <textarea
                    id="create-prize-summary"
                    value={state.prizeSummary}
                    onChange={(event) => update({ type: 'set-field', field: 'prizeSummary', value: event.target.value })}
                    disabled={locked}
                    rows={2}
                    maxLength={PRIZE_SUMMARY_MAX_LENGTH}
                    placeholder="예: 우승팀 현금 100만원 + 트로피"
                    className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 py-3 text-[length:var(--font-size-input)] leading-relaxed text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-[var(--blue500)]/20 disabled:opacity-50"
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>

          {/* Sticky Desktop Live Summary Rail */}
          <aside
            aria-label="실시간 구성 미리보기"
            className="hidden xl:block xl:sticky xl:top-[calc(var(--admin-sticky-top,56px)+16px)] rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 space-y-4"
          >
            <div className="border-b border-[var(--list-row-border)] pb-3">
              <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)]">실시간 구성 미리보기</p>
              <h2 className="mt-0.5 break-words line-clamp-2 text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
                {state.title.trim() || '새 대회 초안'}
              </h2>
            </div>

            <dl className="space-y-2.5 text-[length:var(--font-size-caption)]">
              <div className="flex items-center justify-between gap-2">
                <dt className="shrink-0 text-[var(--text-muted)]">종목</dt>
                <dd className="truncate font-semibold text-[var(--text-strong)]">
                  {selectedSportName ?? '미선택'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="shrink-0 text-[var(--text-muted)]">선택 방식</dt>
                <dd className="rounded-md bg-[var(--tint-blue)] px-2 py-0.5 font-bold text-[var(--blue700)]">
                  {selectedFormat.flow}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="shrink-0 text-[var(--text-muted)]">모집 정원</dt>
                <dd className="font-bold tabular-nums text-[var(--text-strong)]">
                  {state.teamCount ? `${state.teamCount}팀` : '미입력'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="shrink-0 text-[var(--text-muted)]">성별</dt>
                <dd className="truncate font-medium text-[var(--text-body)]">
                  {formatGenderSummary(state)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="shrink-0 text-[var(--text-muted)]">대회 시작</dt>
                <dd className="font-medium tabular-nums text-[var(--text-body)]">
                  {state.scheduledAt ? formatAdminKstDateTimeShort(state.scheduledAt) : '미입력'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="shrink-0 text-[var(--text-muted)]">신청 마감</dt>
                <dd className="font-medium tabular-nums text-[var(--text-body)]">
                  {state.registrationDeadlineAt ? formatAdminKstDateTimeShort(state.registrationDeadlineAt) : '미입력'}
                </dd>
              </div>
              {prizeRailSummary ? (
                <div className="flex items-center justify-between gap-2">
                  <dt className="shrink-0 text-[var(--text-muted)]">상금</dt>
                  <dd className="truncate font-medium text-[var(--text-body)]">{prizeRailSummary}</dd>
                </div>
              ) : null}
            </dl>

            {formatOutcome ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-3 text-[length:var(--font-size-caption)] text-[var(--text-body)] leading-relaxed">
                <p className="font-semibold text-[var(--text-strong)]">예상 대진</p>
                <p className="mt-1">{formatOutcome}</p>
              </div>
            ) : null}

            {state.format === 'staged' ? (
              <div className="rounded-xl border border-[var(--tint-blue-border)] bg-[var(--tint-blue)] p-3 text-[length:var(--font-size-micro)] text-[var(--blue700)] leading-relaxed">
                <p className="font-semibold">여러 단계 초기 구성</p>
                <p className="mt-1">
                  {stagedPreviewPools
                    ? `${stagedPreviewPools.map((pool) => `${pool.name}(${pool.capacity}팀)`).join(' · ')}으로 예선을 먼저 만들고, 결선 단계는 대진 탭에서 이어서 추가해요.`
                    : '초안 생성 시 입력한 팀 수에 맞춰 예선 단계를 먼저 만들고, 결선 단계는 대진 탭에서 자유롭게 추가해요.'}
                </p>
              </div>
            ) : null}

            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-3 text-[length:var(--font-size-micro)] text-[var(--text-muted)] leading-relaxed">
              <p className="font-semibold text-[var(--text-strong)]">운영 팁</p>
              <p className="mt-1">
                대진표·조 편성·팀 배정은 초안 생성 직후 <strong>대진</strong> 탭에서 시각 보드로 바로 짤 수 있어요. 팀이 다 모이지 않아도 빈 슬롯으로 먼저 만들 수 있어요.
              </p>
            </div>
          </aside>
        </div>

        {submitError ? (
          <div ref={submitErrorRef} className="mt-3 scroll-mb-28">
            <AlertBanner message={submitError} />
            {deciderFailedId ? (
              <Link
                href={tournamentInfoHref(deciderFailedId, 'rules')}
                className="inline-flex min-h-[44px] items-center text-[length:var(--font-size-label)] font-semibold text-[var(--blue700)] underline underline-offset-2"
              >
                대회 경기 규칙으로 이동
              </Link>
            ) : null}
          </div>
        ) : null}

        <p className="mt-3 flex items-start gap-2 text-[length:var(--font-size-label)] text-[var(--text-caption)]">
          <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          장소·참가비·규칙·이미지는 초안에서 채워요.
        </p>

        <CreateBottomBar
          status={summarizeBarStatus(state, errors)}
          pending={pending}
          disabled={!canWrite || deciderFailedId !== null}
          cancelHref="/admin/tournaments"
        />
      </form>
    </div>
  );
}

function GenderQuotaGroup({
  state,
  errors,
  disabled,
  onChange,
}: {
  state: CreateFormState;
  errors: CreateFormErrors;
  disabled?: boolean;
  onChange: (field: 'genderMinMale' | 'genderMaxMale' | 'genderMinFemale' | 'genderMaxFemale', value: string) => void;
}) {
  return (
    <div
      role="group"
      aria-labelledby="create-gender-quota-label"
      className="mt-3 grid gap-3 rounded-xl bg-[var(--surface-soft)] p-4"
    >
      <div>
        <p id="create-gender-quota-label" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">
          팀당 남녀 인원
        </p>
        <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-caption)]">
          선택, 비워 두면 조건 없이 받아요
        </p>
        <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          {`초안 기본 최대 선수 수(${SERVER_DEFAULT_MAX_PLAYERS}명) 기준으로 검증해요. 더 큰 인원은 초안 생성 후 대회 정보에서 바꿀 수 있어요.`}
        </p>
      </div>
      {GENDER_QUOTA_ROWS.map((row) => (
        <QuotaRow key={row.label} row={row} state={state} errors={errors} disabled={disabled} onChange={onChange} />
      ))}
      <FieldError id="create-gender-quota-error" focusId="create-gender-min-male" message={errors.genderQuota} />
    </div>
  );
}

function QuotaRow({
  row,
  state,
  errors,
  disabled,
  onChange,
}: {
  row: (typeof GENDER_QUOTA_ROWS)[number];
  state: CreateFormState;
  errors: CreateFormErrors;
  disabled?: boolean;
  onChange: (field: 'genderMinMale' | 'genderMaxMale' | 'genderMinFemale' | 'genderMaxFemale', value: string) => void;
}) {
  const minError = errors[row.min];
  const maxError = errors[row.max];
  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-2">
        <span className="w-10 shrink-0 text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">{row.label}</span>
        <input
          id={row.minId}
          type="number"
          inputMode="numeric"
          min={0}
          max={SERVER_DEFAULT_MAX_PLAYERS}
          placeholder="최소"
          aria-label={`${row.label} 최소`}
          value={state[row.min]}
          disabled={disabled}
          onChange={(event) => onChange(row.min, event.target.value)}
          aria-invalid={Boolean(minError)}
          aria-describedby={minError ? `${row.minId}-error` : undefined}
          className="tm-input h-[44px] min-h-[44px] max-w-[96px]"
        />
        <span aria-hidden="true" className="text-[var(--text-caption)]">~</span>
        <input
          id={row.maxId}
          type="number"
          inputMode="numeric"
          min={0}
          max={SERVER_DEFAULT_MAX_PLAYERS}
          placeholder="최대"
          aria-label={`${row.label} 최대`}
          value={state[row.max]}
          disabled={disabled}
          onChange={(event) => onChange(row.max, event.target.value)}
          aria-invalid={Boolean(maxError)}
          aria-describedby={maxError ? `${row.maxId}-error` : undefined}
          className="tm-input h-[44px] min-h-[44px] max-w-[96px]"
        />
        <span className="text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">명</span>
      </div>
      <FieldError id={`${row.minId}-error`} focusId={row.minId} message={minError} />
      <FieldError id={`${row.maxId}-error`} focusId={row.maxId} message={maxError} />
    </div>
  );
}
