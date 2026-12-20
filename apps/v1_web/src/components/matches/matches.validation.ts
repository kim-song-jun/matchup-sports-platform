import { MATCH_TEXT_LIMITS, submittedTextLength } from '@/lib/create-form-limits';
import { labelToLevelCode } from '@/lib/v1-levels';
import { toMatchPlacePayload } from '@/lib/place';
import type { V1MatchEdit, V1MatchMutationPayload } from '@/types/api';
import type { MatchCreateStep, MatchCreateViewModel } from './matches.types';

/**
 * 개인매치 생성/수정 위저드의 "필수값이 뭔지" 를 판정하는 단일 소스.
 * team-matches.validation.ts 와 동일한 목적 — buildMatchMutationPayload가 하나라도 비면
 * payload 전체를 null로 반환하던 단일 boolean 게이트를 없애고, 스텝별 즉시 검증과 최종 제출
 * 시 결측 필드 안내가 같은 RULES 테이블을 공유하게 한다.
 */

type MatchDraft = MatchCreateViewModel['draft'];

export type MatchFieldKey = keyof MatchDraft | 'sportId' | 'regionId';

export type MatchMissingField = {
  field: MatchFieldKey;
  label: string;
  step: MatchCreateStep;
};

export type MatchValidationContext = {
  sportId: string;
  regionId: string;
  draft: MatchDraft;
};

const defaultGenderRule = '성별 무관';

function parseStartsAt(draft: MatchDraft): Date | null {
  if (!draft.date || !draft.startTime) return null;
  const value = new Date(`${draft.date}T${draft.startTime}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
}

function parseDeadlineAt(draft: MatchDraft): Date | null {
  if (!draft.deadlineDate || !draft.deadlineTime) return null;
  const value = new Date(`${draft.deadlineDate}T${draft.deadlineTime}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
}

function parseEndDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00`);
  const [year, month, day] = value.split('-').map(Number);
  // Date는 2월 30일도 다음 달로 정규화하므로 입력한 달력 날짜와 일치해야 한다.
  return parsed.getFullYear() === year && parsed.getMonth() + 1 === month && parsed.getDate() === day ? parsed : null;
}

function parseEndsAt(draft: MatchDraft): Date | null {
  if (!draft.endTime) return null;
  const date = draft.endDate || draft.date;
  if (!parseEndDate(date)) return null;
  const value = new Date(`${date}T${draft.endTime}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
}

const RULES: Array<{
  field: MatchFieldKey;
  label: string;
  step: MatchCreateStep;
  /** The field cannot be left blank — the wizard marks it with an asterisk. A test ties this flag to the rule failing on a blank form. */
  required?: true;
  isSatisfied: (ctx: MatchValidationContext) => boolean;
}> = [
  { field: 'sportId', label: '종목을 선택해 주세요', step: 'sport', required: true, isSatisfied: (ctx) => Boolean(ctx.sportId) },
  { field: 'title', label: '매치 제목을 입력해 주세요', step: 'info', required: true, isSatisfied: (ctx) => Boolean(ctx.draft.title.trim()) },
  // 입력칸은 글자 수를 세어 보여 줄 뿐 막지 않는다(서버 셈법은 네이티브 maxLength 와 달라서) — 넘으면 이 규칙이 이 단계에서 막는다.
  { field: 'title', label: `제목은 ${MATCH_TEXT_LIMITS.title}자 이내로 적어 주세요`, step: 'info', isSatisfied: (ctx) => submittedTextLength(ctx.draft.title) <= MATCH_TEXT_LIMITS.title },
  { field: 'description', label: `설명은 ${MATCH_TEXT_LIMITS.description}자 이내로 적어 주세요`, step: 'info', isSatisfied: (ctx) => submittedTextLength(ctx.draft.description) <= MATCH_TEXT_LIMITS.description },
  { field: 'costNote', label: `참가비는 ${MATCH_TEXT_LIMITS.costNote}자 이내로 적어 주세요`, step: 'info', isSatisfied: (ctx) => submittedTextLength(ctx.draft.costNote) <= MATCH_TEXT_LIMITS.costNote },
  { field: 'rules', label: `규칙은 ${MATCH_TEXT_LIMITS.rulesText}자 이내로 적어 주세요`, step: 'info', isSatisfied: (ctx) => submittedTextLength(ctx.draft.rules) <= MATCH_TEXT_LIMITS.rulesText },
  { field: 'regionId', label: '지역을 선택해 주세요', step: 'place-time', required: true, isSatisfied: (ctx) => Boolean(ctx.regionId) },
  { field: 'place', label: '장소를 골라 주세요', step: 'place-time', required: true, isSatisfied: (ctx) => Boolean(ctx.draft.place?.name.trim()) },
  { field: 'date', label: '날짜를 입력해 주세요', step: 'place-time', required: true, isSatisfied: (ctx) => Boolean(ctx.draft.date) },
  { field: 'startTime', label: '시작 시간을 입력해 주세요', step: 'place-time', required: true, isSatisfied: (ctx) => Boolean(ctx.draft.startTime) },
  {
    field: 'startTime',
    label: '시작 시간은 지금 이후로 설정해 주세요',
    step: 'place-time',
    isSatisfied: (ctx) => {
      const startsAt = parseStartsAt(ctx.draft);
      if (!startsAt) return true;
      return startsAt > new Date();
    },
  },
  {
    field: 'endDate',
    label: '종료 날짜를 확인해 주세요',
    step: 'place-time',
    isSatisfied: (ctx) => !ctx.draft.endDate || Boolean(parseEndDate(ctx.draft.endDate)),
  },
  {
    field: 'endTime',
    label: '종료 시간도 입력해 주세요',
    step: 'place-time',
    isSatisfied: (ctx) => !ctx.draft.endDate || Boolean(ctx.draft.endTime),
  },
  {
    field: 'endTime',
    label: '종료 시간은 시작 시간보다 늦어야 해요',
    step: 'place-time',
    isSatisfied: (ctx) => {
      if (!ctx.draft.endTime) return true;
      // Date는 24:00을 익일로 정규화하므로 time 입력의 HH:mm 범위를 먼저 확인한다.
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(ctx.draft.endTime)) return false;
      if (ctx.draft.endDate && !parseEndDate(ctx.draft.endDate)) return true;
      const startsAt = parseStartsAt(ctx.draft);
      if (!startsAt) return true;
      // 명시한 종료 날짜만 사용하고, 날짜가 없는 기존 초안은 같은 날로 검증한다. 역전 시각으로 익일을 추론하지 않는다.
      const endsAt = parseEndsAt(ctx.draft);
      return Boolean(endsAt && endsAt > startsAt);
    },
  },
  {
    field: 'deadlineTime',
    label: '신청 마감은 시작 시간보다 빨라야 해요',
    step: 'place-time',
    isSatisfied: (ctx) => {
      const deadlineAt = parseDeadlineAt(ctx.draft);
      if (!deadlineAt) return true;
      const startsAt = parseStartsAt(ctx.draft);
      if (!startsAt) return true;
      return deadlineAt < startsAt;
    },
  },
  // 마감일·마감시간은 "둘 다 비움(마감 없음)" 또는 "둘 다 채움" 두 상태만 유효하다.
  // 한쪽만 채우면 parseDeadlineAt이 null을 반환해 deadlineAt=null(마감 없음)로 조용히
  // 저장되는데, 호스트는 방금 고른 날짜/시간이 반영됐다고 믿는다 — 결측 필드로 명시 안내한다.
  {
    field: 'deadlineDate',
    label: '신청 마감일도 입력해 주세요',
    step: 'place-time',
    isSatisfied: (ctx) => !(ctx.draft.deadlineTime && !ctx.draft.deadlineDate),
  },
  {
    field: 'deadlineTime',
    label: '신청 마감시간도 입력해 주세요',
    step: 'place-time',
    isSatisfied: (ctx) => !(ctx.draft.deadlineDate && !ctx.draft.deadlineTime),
  },
];

export function getMatchMissingFields(ctx: MatchValidationContext): MatchMissingField[] {
  return RULES.filter((rule) => !rule.isSatisfied(ctx)).map(({ field, label, step }) => ({ field, label, step }));
}

/** Whether the wizard must show this field as required (blank is rejected). Fields with a default or an either-or rule are not. */
export function isMatchFieldRequired(field: MatchFieldKey): boolean {
  return RULES.some((rule) => rule.field === field && rule.required);
}

/** RULES에서 특정 필드의 (첫) label/step을 찾는다 — 결측 필드 안내 문구를 한 곳에서만 관리. */
function missingFieldFor(field: MatchFieldKey): MatchMissingField {
  const rule = RULES.find((r) => r.field === field);
  if (!rule) throw new Error(`No validation rule registered for field: ${field}`);
  return { field: rule.field, label: rule.label, step: rule.step };
}

export function getMatchStepErrors(ctx: MatchValidationContext, step: MatchCreateStep): Partial<Record<MatchFieldKey, string>> {
  const errors: Partial<Record<MatchFieldKey, string>> = {};
  for (const missing of getMatchMissingFields(ctx)) {
    if (missing.step === step && !errors[missing.field]) errors[missing.field] = missing.label;
  }
  return errors;
}

/** edit 모드처럼 스텝 구분 없이 한 화면에 모든 필드가 있을 때 쓰는 평탄화된 맵. */
export function toFieldErrorMap(missing: MatchMissingField[]): Partial<Record<MatchFieldKey, string>> {
  const errors: Partial<Record<MatchFieldKey, string>> = {};
  for (const item of missing) {
    if (!errors[item.field]) errors[item.field] = item.label;
  }
  return errors;
}

/** draftFromMatchEdit(matches-create-client.tsx)와 payload 빌더가 공유하는 성별 조건 정규화. */
export function normalizeGenderRule(value?: string | null) {
  if (value === '남' || value === '여') return value;
  return defaultGenderRule;
}

export type MatchPayloadResult =
  | { payload: V1MatchMutationPayload; missingFields?: undefined }
  | { payload?: undefined; missingFields: MatchMissingField[] };

export function buildMatchPayloadResult(draft: MatchDraft, sportId: string, regionId: string): MatchPayloadResult {
  const ctx: MatchValidationContext = { sportId, regionId, draft };
  const missingFields = getMatchMissingFields(ctx);
  if (missingFields.length > 0) return { missingFields };

  const startsAt = parseStartsAt(draft);
  if (!startsAt) {
    // RULES의 'date'/'startTime' 존재 검사(빈 문자열 아님)는 통과했지만 실제로는
    // new Date(...)가 실패하는 값 — 예: localStorage에서 복원된 손상된 draft.
    // 단언 후 크래시 대신 결측 필드로 되돌려 상위 UI가 그 스텝으로 안내하게 한다.
    return { missingFields: [missingFieldFor('date'), missingFieldFor('startTime')] };
  }
  const endsAt = parseEndsAt(draft);
  const deadlineAt = parseDeadlineAt(draft);

  return {
    payload: {
      sportId,
      regionId,
      title: draft.title.trim(),
      description: draft.description.trim() || null,
      imageUrl: draft.image || null,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt ? endsAt.toISOString() : null,
      deadlineAt: deadlineAt ? deadlineAt.toISOString() : null,
      // 주최자가 참가하면 최소 정원은 2명(나 + 1명) — UI 스테퍼와 같은 하한을 여기서도 강제한다.
      capacity: Math.max(Number(draft.capacity) || 1, draft.hostParticipates ? 2 : 1),
      hostParticipates: draft.hostParticipates,
      ...toMatchPlacePayload(draft.place),
      rulesText: draft.rules.trim() || null,
      minLevelCode: labelToLevelCode(draft.minLevel),
      maxLevelCode: labelToLevelCode(draft.maxLevel),
      genderRule: normalizeGenderRule(draft.gender),
      costNote: draft.costNote.trim() || null,
    },
  };
}

/**
 * 수정 저장이 확정 참가자를 다시 신청받게 만드는가 — 서버 `MatchesService.update`의
 * `requiresReconfirmation`(시작·종료 시각, 장소 이름·주소·제공자 id·좌표 중 하나라도 바뀜)과
 * 같은 조건이어야 한다. 화면이 더 넓게 잡으면 취소되지 않는데 경고하고, 좁게 잡으면 경고 없이
 * 전원이 취소된다(MD-QA #120).
 */
export function requiresParticipantReconfirmation(
  form: V1MatchEdit['form'],
  payload: V1MatchMutationPayload,
): boolean {
  const time = (value: string | null | undefined) => (value ? new Date(value).getTime() : null);
  return (
    time(form.startsAt) !== time(payload.startsAt)
    || time(form.endsAt) !== time(payload.endsAt)
    || form.manualPlaceName !== payload.manualPlaceName
    || (form.addressText ?? null) !== (payload.addressText ?? null)
    || (form.placeProviderId ?? null) !== (payload.placeProviderId ?? null)
    || (form.placeLatitude ?? null) !== (payload.placeLatitude ?? null)
    || (form.placeLongitude ?? null) !== (payload.placeLongitude ?? null)
  );
}

/** CreateProgress 배지: 각 스텝이 자기 필수 필드를 전부 채웠는지(필수 필드가 없는 스텝은 항상 완료). */
export function getCompleteMatchSteps(ctx: MatchValidationContext, steps: MatchCreateStep[]): MatchCreateStep[] {
  const missingSteps = new Set(getMatchMissingFields(ctx).map((item) => item.step));
  return steps.filter((step) => !missingSteps.has(step));
}
