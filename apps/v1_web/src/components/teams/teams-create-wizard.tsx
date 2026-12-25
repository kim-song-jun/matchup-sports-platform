'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { Check, MapPin, Search } from 'lucide-react';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { FieldErrorText } from '@/components/v1-ui/create-form-fields';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import { useCreateCtaSpace } from '@/components/v1-ui/use-create-cta-space';
import { extractErrorMessage } from '@/lib/error-message';
import { TEAM_NAME_TAKEN_MESSAGE } from '@/lib/team-error-messages';
import { isTeamLogoPreset, TEAM_LOGO_PRESETS } from '@/lib/team-logo-presets';
import {
  ACTIVITY_DAY_OPTIONS,
  ACTIVITY_TIME_SLOT_OPTIONS,
  TeamCapacityField,
  TeamCoverImageField,
  TeamFormPreview,
  TeamMembershipFeeField,
} from './teams-page';
import { submittedTextLength } from '@/lib/create-form-limits';
import { TeamHomePlaceField } from './team-home-place-field';
import { TEAM_ACTIVITY_MEMO_MAX_LENGTH, TEAM_INTRODUCTION_MAX_LENGTH, TEAM_NAME_MAX_LENGTH, teamTextLimitErrors } from './teams.limits';
import type { TeamFormViewModel } from './teams.types';

export type WizardStep = 1 | 2 | 3 | 4;

const STEPS: ReadonlyArray<{ title: string; sub: string }> = [
  { title: '팀 기본 정보', sub: '팀 이름과 로고를 정해 주세요' },
  { title: '종목과 팀 소개', sub: '어떤 종목의 팀인지, 어떤 팀인지 알려 주세요' },
  { title: '활동 정보', sub: '주로 활동하는 지역과 일정을 알려 주세요' },
  { title: '멤버 정보', sub: '어떤 사람들이 모여 있는지 알려 주세요. 정확하지 않아도 괜찮아요.' },
];

/** 만들 때 고르는 활동 유형 — 서버가 받는 값 중 6개만 보여 준다(팀매치·초보 환영은 팀 수정에서 그대로 다룬다). */
const CREATE_ACTIVITY_TYPE_OPTIONS = [
  { value: 'regular_meetup', label: '정기 모임' },
  { value: 'friendly_match', label: '친선 경기' },
  { value: 'tournament_prep', label: '대회 준비' },
  { value: 'training', label: '훈련/레슨' },
  { value: 'free_participation', label: '자유 참여' },
  { value: 'competitive', label: '실력 중심' },
] as const;

const GENDER_OPTIONS = ['성별 무관', '남', '여'] as const;

const LEVEL_LABELS = ['입문', '초보', '중수', '고수'] as const;
const ALL_LEVELS_LABEL = '전체 레벨';

/** 저장된 레벨 글자("초보-중수", "전체 레벨")를 칩 위치 범위로 바꾼다. 비었거나 모르는 값이면 null. */
export function levelRangeFromLabel(label: string): [number, number] | null {
  const trimmed = label.trim();
  if (!trimmed) return null;
  if (trimmed === ALL_LEVELS_LABEL) return [0, LEVEL_LABELS.length - 1];
  const parts = trimmed.split(/[-~]/).map((part) => part.trim()).filter(Boolean);
  const indexes = parts.map((part) => LEVEL_LABELS.indexOf(part as (typeof LEVEL_LABELS)[number]));
  if (indexes.length === 0 || indexes.some((index) => index < 0)) return null;
  return [Math.min(...indexes), Math.max(...indexes)];
}

/** 칩 위치 범위를 저장하는 글자로 바꾼다. 네 단계를 모두 고르면 "전체 레벨"이다. */
export function levelLabelFromRange(range: readonly [number, number] | null): string {
  if (!range) return '';
  const [low, high] = range;
  if (low === 0 && high === LEVEL_LABELS.length - 1) return ALL_LEVELS_LABEL;
  if (low === high) return LEVEL_LABELS[low];
  return `${LEVEL_LABELS[low]}-${LEVEL_LABELS[high]}`;
}

/**
 * 레벨 칩을 누를 때의 규칙 — 고른 칩은 늘 이어진 한 덩어리다.
 * 바깥 칩을 누르면 사이를 채워 넓히고, 끝 칩을 누르면 줄이며, 안쪽 칩을 누르면 그 칩 하나만 남긴다.
 */
export function toggleLevelRange(range: readonly [number, number] | null, index: number): [number, number] | null {
  if (!range) return [index, index];
  const [low, high] = range;
  if (index >= low && index <= high) {
    if (low === high) return null;
    if (index === low) return [low + 1, high];
    if (index === high) return [low, high - 1];
    return [index, index];
  }
  return [Math.min(low, index), Math.max(high, index)];
}

type RegionOption = { id: string; name: string; shortName?: string; parentName?: string };

function normalizeRegions(regions: RegionOption[]): Array<RegionOption & { parentName: string; shortName: string }> {
  return regions.map((region) => {
    if (region.parentName && region.shortName) return region as RegionOption & { parentName: string; shortName: string };
    const [parentName = '', ...shortNameParts] = region.name.split(' ');
    return {
      ...region,
      parentName: region.parentName ?? parentName,
      shortName: region.shortName ?? (shortNameParts.join(' ') || region.name),
    };
  });
}

/**
 * 팀 만들기 — 한 화면에 한 묶음씩 4단계로 나눠 받는다.
 * 1 이름·로고 → 2 종목·소개 → 3 활동 지역·일정 → 4 멤버 정보(마지막 버튼이 "팀 만들기").
 * 필수는 이름·종목·활동 지역뿐이다. 값과 현재 단계는 부모(TeamCreatePageClient)가 쥐고 있다 — 뒤로가기가
 * 이전 단계로 가려면 입력 보호 장치(부모)가 단계를 알아야 해서다.
 */
export function TeamCreateWizardView({
  model,
  step,
  onStepChange,
  sportsLoading = false,
  cancelHref = '/teams',
}: {
  model: TeamFormViewModel;
  step: WizardStep;
  onStepChange: (step: WizardStep) => void;
  /** 종목 목록을 아직 받는 중 — 2단계의 종목 칸만 자리표시로 둔다. */
  sportsLoading?: boolean;
  cancelHref?: string;
}) {
  const team = model.team;
  const form = model.form;
  const [regionSheetOpen, setRegionSheetOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  const stepChangedRef = useRef(false);
  useCreateCtaSpace(fixedCtaRef);

  const nameTaken = Boolean(form?.nameError);
  const submitError = form?.error ?? null;
  // 이름 중복은 종목·지역까지 알아야 가려진다 — 뒤 단계에서 알게 되면 이름을 고칠 수 있는 1단계로 돌려보낸다.
  const nameTakenByServer = submitError === TEAM_NAME_TAKEN_MESSAGE;

  useEffect(() => {
    if (nameTakenByServer) onStepChange(1);
  }, [nameTakenByServer, submitError, onStepChange]);

  useEffect(() => {
    // 처음 그릴 때는 건드리지 않는다 — 단계가 바뀔 때만 맨 위로 올리고 제목에 초점을 옮겨 읽어 준다.
    if (!stepChangedRef.current) {
      stepChangedRef.current = true;
      return;
    }
    const scroller = headingRef.current?.closest<HTMLElement>('.tm-scroll-area');
    scroller?.scrollTo?.({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const limitErrors = teamTextLimitErrors(team);
  const canAdvance =
    step === 1 ? team.name.trim().length > 0 && !nameTaken && !limitErrors.name
    : step === 2 ? Boolean(form?.sportId) && !limitErrors.description
    : step === 3 ? Boolean(form?.regionId) && !limitErrors.activityMemo && !limitErrors.homePlace
    : true;
  const submitting = Boolean(form?.submitting);
  const primaryDisabled = !form || submitting || !canAdvance;

  function goNext() {
    if (primaryDisabled) return;
    if (step === 3 && nameTaken) {
      onStepChange(1);
      return;
    }
    if (step < 4) {
      onStepChange((step + 1) as WizardStep);
      return;
    }
    if (nameTaken) {
      onStepChange(1);
      return;
    }
    form?.onSubmit();
  }

  function goBack() {
    if (step > 1) onStepChange((step - 1) as WizardStep);
  }

  // 키보드가 올라오거나 하단 버튼이 있어도 입력 중인 칸이 가리지 않게 가운데로 끌어온다.
  function revealFocusedField(event: FocusEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches('input, textarea, select')) return;
    requestAnimationFrame(() => {
      if (document.activeElement === target) target.scrollIntoView?.({ block: 'center' });
    });
  }

  const previewSport = form?.sports.find((sport) => sport.id === form.sportId)?.name ?? team.sports[0] ?? '';
  const previewRegion = form?.regions.find((region) => region.id === form.regionId)?.name ?? team.region ?? '';
  const primaryLabel = step < 4 ? '다음' : submitting ? '만드는 중' : '팀 만들기';
  const showErrorCard = Boolean(submitError) && (step === 4 || (step === 1 && submitError !== form?.nameError));

  return (
    <>
      <div className="tm-desktop-page-head tm-show-desktop">
        <AppBackLink className="tm-desktop-back" fallbackHref={cancelHref}>
          <ChevronLeftIcon size={22} strokeWidth={2.2} aria-hidden="true" />
        </AppBackLink>
        <h1 className="tm-text-heading">팀 만들기</h1>
      </div>
      <div className="tm-team-form-grid tm-content-enter">
        <div className="tm-create-shell tm-team-form-main" onFocusCapture={revealFocusedField}>
          <CreateProgress step={step} />
          <h2 ref={headingRef} tabIndex={-1} className="tm-text-heading" style={{ marginTop: 20, outline: 'none' }}>{STEPS[step - 1].title}</h2>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>{STEPS[step - 1].sub}</div>
          {showErrorCard ? (
            <div role="alert">
              <Card pad={16} className="tm-on-tint" style={{ marginTop: 16, background: 'var(--red50)' }}>
                <div className="tm-text-label">만들 수 없어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>{submitError}</div>
              </Card>
            </div>
          ) : null}
          {step === 1 ? <StepNameLogo team={team} form={form} /> : null}
          {step === 2 ? <StepSportIntro team={team} form={form} sportsLoading={sportsLoading} /> : null}
          {step === 3 ? <StepActivity team={team} form={form} onOpenRegion={() => setRegionSheetOpen(true)} /> : null}
          {step === 4 ? <StepMembers team={team} form={form} /> : null}
        </div>
        <aside className="tm-team-form-rail tm-show-desktop" aria-label="팀 미리보기">
          <TeamFormPreview team={team} sportName={previewSport} regionName={previewRegion} editing={false} />
          <button className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" type="button" disabled={primaryDisabled} onClick={goNext}>{primaryLabel}</button>
          {step > 1 ? (
            <button className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" type="button" onClick={goBack}>이전</button>
          ) : (
            <Link className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" href={cancelHref}>취소</Link>
          )}
        </aside>
      </div>
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-team-form-cta tm-hide-desktop">
        <div style={{ display: 'grid', gridTemplateColumns: step > 1 ? '1fr 2fr' : '1fr', gap: 8 }}>
          {step > 1 ? <button className="tm-btn tm-btn-lg tm-btn-neutral" type="button" onClick={goBack}>이전</button> : null}
          <button className="tm-btn tm-btn-lg tm-btn-primary" type="button" disabled={primaryDisabled} onClick={goNext}>{primaryLabel}</button>
        </div>
      </div>
      {regionSheetOpen && form ? (
        <RegionSheet
          regions={form.regions}
          value={form.regionId}
          onSelect={(regionId) => form.onRegionChange(regionId)}
          onClose={() => setRegionSheetOpen(false)}
        />
      ) : null}
    </>
  );
}

function CreateProgress({ step }: { step: WizardStep }) {
  return (
    <div className="tm-create-progress" style={{ paddingTop: 4 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <span
          className="tm-badge tm-badge-blue"
          role="progressbar"
          aria-valuenow={step}
          aria-valuemin={1}
          aria-valuemax={4}
          aria-label={`팀 만들기 ${step}단계/4단계`}
        >
          {step}/4단계
        </span>
      </div>
      <div className="tm-create-bars" aria-hidden="true">
        {[1, 2, 3, 4].map((item) => <span key={item} data-active={item <= step} />)}
      </div>
    </div>
  );
}

/** 라벨 줄 — 필수는 별표, 나머지는 "(선택)", 글자 수 한도가 있으면 오른쪽에 센다(넘으면 강조색). */
function FieldLabel({ children, required, optional, counter, counterOver }: { children: ReactNode; required?: boolean; optional?: boolean; counter?: string; counterOver?: boolean }) {
  return (
    <div className="tm-text-label" style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
      <span>{children}</span>
      {required ? <span aria-hidden="true" style={{ color: 'var(--red500)' }}>*</span> : null}
      {optional ? <span className="tm-text-caption" style={{ fontWeight: 400 }}>(선택)</span> : null}
      {counter ? <span className="tm-text-caption" style={{ fontWeight: 400, marginLeft: 'auto', color: counterOver ? 'var(--orange700)' : undefined }}>{counter}</span> : null}
    </div>
  );
}

type StepProps = { team: TeamFormViewModel['team']; form: TeamFormViewModel['form'] };

function StepNameLogo({ team, form }: StepProps) {
  const errorId = useId();
  const nameError = form?.nameError;
  const limitError = teamTextLimitErrors(team).name;
  // 이름 중복 확인은 종목·지역이 있어야 돈다 — 둘은 뒤 단계에서 고르므로, 그때 알려 준다고 사실대로 말한다.
  const nameCheckHint = form?.sportId && form.regionId
    ? '같은 종목·지역에 같은 이름이 있는지 바로 알려드려요'
    : '같은 이름의 팀이 있으면 종목과 활동 지역을 고른 뒤 알려드려요';
  return (
    <>
      {nameError ? (
        <div role="alert">
          <Card pad={16} className="tm-on-tint" style={{ marginTop: 16, background: 'var(--red50)' }}>
            <div className="tm-text-caption">같은 종목·지역에 이미 같은 이름의 팀이 있어요. 이름을 바꿔 주세요.</div>
          </Card>
        </div>
      ) : null}
      <div className="tm-create-field">
        <FieldLabel required counter={`${submittedTextLength(team.name)}/${TEAM_NAME_MAX_LENGTH}`} counterOver={Boolean(limitError)}>
          <label htmlFor={`${errorId}-name`}>팀 이름</label>
        </FieldLabel>
        <div className={`tm-create-input ${nameError || limitError ? 'tm-create-input-error' : ''}`}>
          <input
            id={`${errorId}-name`}
            className="tm-create-native-input"
            type="text"
            value={team.name}
            placeholder="예: 성수 풋살 크루"
            aria-invalid={nameError || limitError ? true : undefined}
            aria-describedby={nameError ? errorId : limitError ? `${errorId}-limit` : undefined}
            onChange={(event) => form?.onFieldChange('name', event.target.value)}
          />
        </div>
        <FieldErrorText id={errorId} message={nameError} />
        <FieldErrorText id={`${errorId}-limit`} message={limitError} />
        {nameError ? null : <div className="tm-text-caption" style={{ marginTop: 8 }}>{nameCheckHint}</div>}
      </div>
      <LogoSection teamName={team.name} logoUrl={team.logoUrl} uploadImage={form?.uploadImage} onChange={(url) => form?.onFieldChange('logoUrl', url)} />
      {/* 팀 정보 수정과 같은 칸 — 안 고르면 기본(팀 로고가 흐리게 깔리는 배경)이다(팀장·매니저는 나중에 팀 상세에서도 바꾼다). */}
      <TeamCoverImageField coverImageUrl={team.coverImageUrl ?? null} uploadImage={form?.uploadImage} onChange={(url) => form?.onFieldChange('coverImageUrl', url)} />
    </>
  );
}

/** 기본 로고(미리 정해진 것 중에서) 또는 내 사진 — 둘 다 draft.logoUrl 하나로 저장된다. */
function LogoSection({
  teamName,
  logoUrl,
  uploadImage,
  onChange,
}: {
  teamName: string;
  logoUrl: string | null;
  uploadImage?: (file: File) => Promise<string>;
  onChange: (url: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'preset' | 'upload'>('preset');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file || !uploadImage) return;
    setError(null);
    setUploading(true);
    try {
      onChange(await uploadImage(file));
    } catch (err) {
      setError(extractErrorMessage(err, '이미지를 올리지 못했어요. 다시 시도해 주세요.'));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="tm-create-field">
      <FieldLabel optional>팀 로고</FieldLabel>
      <div className="tm-team-form-chip-row" role="group" aria-label="로고 방식 선택">
        {([['preset', '기본 로고'], ['upload', '사진 올리기']] as const).map(([value, label]) => (
          <button key={value} type="button" className={`tm-chip ${mode === value ? 'tm-chip-active' : ''}`} aria-pressed={mode === value} onClick={() => setMode(value)}>
            {label}
          </button>
        ))}
      </div>
      <div className="tm-team-wizard-logo">
        <TeamAvatar name={teamName} logoUrl={logoUrl} size="xl" />
        {mode === 'preset' ? (
          <div className="tm-team-logo-presets" role="group" aria-label="기본 팀 로고 선택">
            {TEAM_LOGO_PRESETS.map((presetUrl, index) => {
              const selected = isTeamLogoPreset(logoUrl) && logoUrl === presetUrl;
              return (
                <button
                  key={presetUrl}
                  type="button"
                  className="tm-team-logo-preset"
                  aria-label={`기본 팀 로고 ${index + 1}`}
                  aria-pressed={selected}
                  onClick={() => onChange(presetUrl)}
                >
                  <TeamAvatar name={`기본 팀 로고 ${index + 1}`} logoUrl={presetUrl} size="md" />
                  {selected ? <span className="tm-team-logo-check" aria-hidden="true"><Check size={12} strokeWidth={3} /></span> : null}
                </button>
              );
            })}
          </div>
        ) : (
          <button type="button" className="tm-btn tm-btn-md tm-btn-neutral" disabled={uploading || !uploadImage} onClick={() => inputRef.current?.click()}>
            {uploading ? '올리는 중…' : '내 사진 고르기'}
          </button>
        )}
        <input ref={inputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(event) => void handleFile(event.target.files?.[0])} />
      </div>
      <div className="tm-text-caption" style={{ marginTop: 8, textAlign: 'center' }}>기본 로고로 시작해요. 나중에 내 사진으로 바꿀 수 있어요.</div>
      {error ? <div className="tm-text-caption" style={{ color: 'var(--red700)', marginTop: 8 }}>{error}</div> : null}
    </div>
  );
}

function StepSportIntro({ team, form, sportsLoading }: StepProps & { sportsLoading: boolean }) {
  const id = useId();
  const introError = teamTextLimitErrors(team).description;
  return (
    <>
      <div className="tm-create-field">
        <FieldLabel required>종목</FieldLabel>
        {!form || sportsLoading ? (
          <div className="tm-team-form-chip-row" role="status" aria-label="종목 목록 불러오는 중">
            {[80, 56, 72, 64].map((width) => (
              <span key={width} className="tm-chip tm-on-tint" aria-hidden="true" style={{ width, background: 'var(--grey100)', color: 'transparent' }} />
            ))}
          </div>
        ) : form.sports.length === 0 ? (
          <div className="tm-text-caption" style={{ marginTop: 8 }} role="alert">종목을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</div>
        ) : (
          <div className="tm-team-form-chip-row" role="group" aria-label="종목 선택">
            {form.sports.map((sport) => (
              <button
                key={sport.id}
                type="button"
                className={`tm-chip ${form.sportId === sport.id ? 'tm-chip-active' : ''}`}
                aria-pressed={form.sportId === sport.id}
                onClick={() => form.onSportChange(sport.id)}
              >
                {sport.name}
              </button>
            ))}
          </div>
        )}
        <div className="tm-text-caption" style={{ marginTop: 8 }}>종목을 골라야 다음으로 넘어가요.</div>
      </div>
      <div className="tm-create-field">
        <FieldLabel optional counter={`${submittedTextLength(team.description)}/${TEAM_INTRODUCTION_MAX_LENGTH}`} counterOver={Boolean(introError)}>
          <label htmlFor={`${id}-intro`}>팀 소개</label>
        </FieldLabel>
        <div className={`tm-create-input tm-create-input-multiline tm-team-intro-large ${introError ? 'tm-create-input-error' : ''}`}>
          <textarea
            id={`${id}-intro`}
            className="tm-create-native-input"
            rows={8}
            value={team.description}
            placeholder="예: 주 1회 꾸준히 함께 경기할 멤버를 찾아요."
            aria-invalid={introError ? true : undefined}
            aria-describedby={introError ? `${id}-intro-error` : undefined}
            onChange={(event) => form?.onFieldChange('description', event.target.value)}
          />
        </div>
        <FieldErrorText id={`${id}-intro-error`} message={introError} />
        <div className="tm-text-caption" style={{ marginTop: 8 }}>팀 목록과 팀 상세에 보여요. 여러 줄로 적어도 돼요.</div>
      </div>
    </>
  );
}

function StepActivity({ team, form, onOpenRegion }: StepProps & { onOpenRegion: () => void }) {
  const id = useId();
  const memoError = teamTextLimitErrors(team).activityMemo;
  const toggle = (field: 'activityDays' | 'activityTimeSlots' | 'activityTypes', value: string) => {
    const current = team[field];
    form?.onFieldChange(field, current.includes(value) ? current.filter((item) => item !== value) : [...current, value]);
  };
  const region = form?.regions.find((item) => item.id === form.regionId);
  const filled = Boolean(region);
  return (
    <>
      <div className="tm-text-body-lg tm-team-wizard-section">
        활동 지역 <span aria-hidden="true" style={{ color: 'var(--red500)' }}>*</span>
        <span className="sr-only">(필수)</span>
      </div>
      <button type="button" className="tm-region-row" data-empty={filled ? undefined : 'true'} disabled={!form} onClick={onOpenRegion} aria-haspopup="dialog">
        <span className="tm-region-row-icon" aria-hidden="true"><MapPin size={20} /></span>
        <span className="tm-region-row-text">
          <span className="tm-region-row-label">{filled && form?.regionPrefilled ? '내 활동 지역' : '활동 지역'}</span>
          <span className="tm-region-row-value">{filled ? region?.name : '지역을 선택해 주세요'}</span>
        </span>
        <span className="tm-region-row-action" aria-hidden="true">{filled ? '변경' : '선택'}</span>
      </button>
      <div className="tm-text-caption" style={{ marginTop: 8 }}>
        {filled
          ? `${form?.regionPrefilled ? '내 활동 지역으로 채웠어요. ' : ''}눌러서 바꿀 수 있어요. 팀 추천과 지역 검색에 쓰여요.`
          : '지역을 골라야 다음으로 넘어가요. 팀 추천과 지역 검색에 쓰여요.'}
      </div>

      <TeamHomePlaceField team={team} form={form} />

      <div className="tm-team-wizard-divider" />
      <div className="tm-text-body-lg tm-team-wizard-section">
        활동 일정 <span className="tm-text-caption" style={{ fontWeight: 400 }}>모두 선택 사항이에요</span>
      </div>

      <div className="tm-create-field">
        <FieldLabel>활동 요일</FieldLabel>
        <div className="tm-day-row" role="group" aria-label="활동 요일">
          {ACTIVITY_DAY_OPTIONS.map((option) => {
            const on = team.activityDays.includes(option.value);
            return (
              <button key={option.value} type="button" className="tm-day-btn" aria-pressed={on} onClick={() => toggle('activityDays', option.value)}>
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="tm-create-field">
        <FieldLabel>활동 시간대</FieldLabel>
        <div className="tm-chip-row-fit" role="group" aria-label="활동 시간대">
          {ACTIVITY_TIME_SLOT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`tm-chip ${team.activityTimeSlots.includes(option.value) ? 'tm-chip-active' : ''}`}
              aria-pressed={team.activityTimeSlots.includes(option.value)}
              onClick={() => toggle('activityTimeSlots', option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div className="tm-create-field">
        <FieldLabel>활동 유형</FieldLabel>
        <div className="tm-team-form-chip-row" role="group" aria-label="활동 유형">
          {CREATE_ACTIVITY_TYPE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`tm-chip ${team.activityTypes.includes(option.value) ? 'tm-chip-active' : ''}`}
              aria-pressed={team.activityTypes.includes(option.value)}
              onClick={() => toggle('activityTypes', option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div className="tm-create-field">
        <FieldLabel counter={`${submittedTextLength(team.activityMemo)}/${TEAM_ACTIVITY_MEMO_MAX_LENGTH}`} counterOver={Boolean(memoError)}>
          <label htmlFor={`${id}-memo`}>활동 메모</label>
        </FieldLabel>
        <div className={`tm-create-input ${memoError ? 'tm-create-input-error' : ''}`}>
          <input
            id={`${id}-memo`}
            className="tm-create-native-input"
            type="text"
            value={team.activityMemo}
            placeholder="예: 홈 구장, 우천 시 실내 구장으로 변경"
            aria-invalid={memoError ? true : undefined}
            aria-describedby={memoError ? `${id}-memo-error` : undefined}
            onChange={(event) => form?.onFieldChange('activityMemo', event.target.value)}
          />
        </div>
        <FieldErrorText id={`${id}-memo-error`} message={memoError} />
      </div>
    </>
  );
}

function StepMembers({ team, form }: StepProps) {
  const levelRange = levelRangeFromLabel(team.level);
  return (
    <>
      <div className="tm-create-field">
        <FieldLabel>성별 조건</FieldLabel>
        <div className="tm-seg-big" role="group" aria-label="성별 조건 선택">
          {GENDER_OPTIONS.map((option) => (
            <button key={option} type="button" aria-pressed={team.genderRule === option} onClick={() => form?.onFieldChange('genderRule', option)}>
              {option}
            </button>
          ))}
        </div>
      </div>
      <div className="tm-create-field">
        <FieldLabel optional>팀 레벨</FieldLabel>
        <div className="tm-team-form-chip-row" role="group" aria-label="팀 레벨 선택">
          {LEVEL_LABELS.map((label, index) => {
            const on = levelRange !== null && index >= levelRange[0] && index <= levelRange[1];
            return (
              <button
                key={label}
                type="button"
                className={`tm-chip ${on ? 'tm-chip-active' : ''}`}
                aria-pressed={on}
                onClick={() => form?.onFieldChange('level', levelLabelFromRange(toggleLevelRange(levelRange, index)))}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="tm-text-caption" style={{ marginTop: 8 }}>
          연달아 여러 단계를 고르면 범위로 저장돼요 (초보-중수). 네 단계를 모두 고르면 전체 레벨이에요. 고르지 않아도 돼요.
        </div>
      </div>
      <TeamCapacityField value={team.capacity} editing={false} optional onChange={(value) => form?.onFieldChange('capacity', value)} />
      <TeamMembershipFeeField value={team.membershipFee} optional onChange={(value) => form?.onFieldChange('membershipFee', value)} />
      <div className="tm-text-caption" style={{ marginTop: 8 }}>회비는 나중에 팀 정보 수정에서 바꿀 수 있어요.</div>
    </>
  );
}

/**
 * 활동 지역 고르는 시트 — 왼쪽에서 시도, 오른쪽에서 그 시도의 시군구를 고른다.
 * 시도만 바꾸면 시군구는 비워 두고 직접 고르게 한다. "선택 완료"를 눌러야 반영된다.
 */
function RegionSheet({
  regions,
  value,
  onSelect,
  onClose,
}: {
  regions: RegionOption[];
  value: string;
  onSelect: (regionId: string) => void;
  onClose: () => void;
}) {
  const normalized = normalizeRegions(regions);
  const parentNames = Array.from(new Set(normalized.map((region) => region.parentName).filter(Boolean)));
  const current = normalized.find((region) => region.id === value);
  const [parent, setParent] = useState(current?.parentName ?? parentNames[0] ?? '');
  const [pendingId, setPendingId] = useState(current?.id ?? '');
  const [query, setQuery] = useState('');
  const searchId = useId();

  const compact = (text: string) => text.replace(/\s+/g, '');
  const keyword = compact(query.trim());
  const searching = keyword.length > 0;
  const districts = searching
    ? normalized.filter((region) => compact(region.name).includes(keyword)).slice(0, 50)
    : normalized.filter((region) => region.parentName === parent);

  function chooseParent(name: string) {
    if (name === parent) return;
    setParent(name);
    setPendingId('');
  }

  return (
    <BottomSheet open title="활동 지역" onClose={onClose}>
      <div className="tm-region-sheet">
        <div className="tm-region-sheet-search">
          <Search size={16} aria-hidden="true" />
          <input
            id={searchId}
            type="search"
            aria-label="지역 검색"
            placeholder="지역 검색 (예: 성동)"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="tm-region-sheet-body" data-searching={searching ? 'true' : undefined}>
          {searching ? null : (
            <div className="tm-region-sheet-sido" role="group" aria-label="시도 선택">
              {parentNames.map((name) => (
                <button key={name} type="button" aria-pressed={name === parent} onClick={() => chooseParent(name)}>
                  {name}
                </button>
              ))}
            </div>
          )}
          <div className="tm-region-sheet-district" role="group" aria-label="시군구 선택">
            {districts.length === 0 ? (
              <div className="tm-text-caption" style={{ padding: 16 }}>{searching ? '찾는 지역이 없어요.' : '지역을 불러오지 못했어요.'}</div>
            ) : districts.map((region) => (
              <button key={region.id} type="button" aria-pressed={region.id === pendingId} onClick={() => setPendingId(region.id)}>
                <span>{searching ? region.name : region.shortName}</span>
                {region.id === pendingId ? <Check size={16} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        </div>
        <div className="tm-region-sheet-cta">
          <button
            type="button"
            className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block"
            disabled={!pendingId}
            onClick={() => {
              onSelect(pendingId);
              onClose();
            }}
          >
            선택 완료
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
