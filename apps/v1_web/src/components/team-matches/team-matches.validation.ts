import { ruleDraftMatches, validTeamMatchPeriods } from './team-match-rules-draft';
import { submittedTextLength, TEAM_MATCH_TEXT_LIMITS } from '@/lib/create-form-limits';
import { toMatchPlacePayload } from '@/lib/place';
import { isWonAmount } from '@/lib/won-amount';
import { formatCostNote, parseCostNote } from './team-match-cost-note';
import { teamMatchDateErrors } from '@/lib/team-match-dates';
import { parseTeamMatchLevelRange } from '@/lib/team-match-level-range';
import type { V1TeamMatchMutationPayload } from '@/types/api';
import type { TeamMatchCreateStep, TeamMatchCreateViewModel } from './team-matches.types';
import { kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { parseTeamFoulThresholdInput, TEAM_FOUL_THRESHOLD_ERROR } from '@/lib/team-foul-counter';

/**
 * 팀매치 생성/수정 위저드의 "필수값이 뭔지" 를 판정하는 단일 소스.
 *
 * 이전에는 buildTeamMatchMutationPayload 가 하나라도 비면 무조건 payload 전체를 null로
 * 반환하는 단일 boolean 게이트였다. 그래서 사용자가 실제로 겪은 사고(종목·지역·제목은 이미
 * 채워져 있는데 "종목, 지역, 제목, 장소, 날짜를 모두 입력해 주세요" 라는 고정 문구가 뜬 것)가
 * 발생했다. 이 파일의 RULES 테이블이 "무엇이 왜 필요한지"의 유일한 출처이며,
 * ① 스텝 이동 시 즉시 검증(getTeamMatchStepErrors) ② 최종 제출 시 실제 결측 필드 안내
 * (buildTeamMatchPayloadResult) 둘 다 이 테이블을 재사용해 문자열 드리프트를 구조적으로 막는다.
 */

type TeamMatchDraft = TeamMatchCreateViewModel['draft'];

export type TeamMatchFieldKey = keyof TeamMatchDraft | 'hostTeamId' | 'sportId' | 'regionId';

export type TeamMatchMissingField = {
  field: TeamMatchFieldKey;
  label: string;
  step: TeamMatchCreateStep;
};

export type TeamMatchValidationContext = {
  hostTeamId: string;
  sportId: string;
  regionId: string;
  draft: TeamMatchDraft;
  existingDeadlineAt?: string | null;
  requireRules?: boolean;
};

const defaultGenderRule = '성별 무관';

// 날짜·시간 입력은 KST 벽시계다 — 브라우저 시간대와 무관하게 KST 로 해석한다.
function parseStartsAt(draft: TeamMatchDraft): string | null {
  if (!draft.date || !draft.startTime) return null;
  return kstDatetimeLocalToIso(`${draft.date}T${draft.startTime}`);
}

function parseDeadlineAt(draft: TeamMatchDraft): string | null {
  if (!draft.deadlineDate || !draft.deadlineTime) return null;
  return kstDatetimeLocalToIso(`${draft.deadlineDate}T${draft.deadlineTime}`);
}

function parseEndsAt(draft: TeamMatchDraft): string | null {
  if (!draft.endTime) return null;
  return kstDatetimeLocalToIso(`${draft.endDate || draft.date}T${draft.endTime}`);
}

const RULES: Array<{
  field: TeamMatchFieldKey;
  label: string;
  step: TeamMatchCreateStep;
  isSatisfied: (ctx: TeamMatchValidationContext) => boolean;
}> = [
  { field: 'hostTeamId', label: '팀을 선택해 주세요', step: 'team', isSatisfied: (ctx) => Boolean(ctx.hostTeamId) },
  { field: 'sportId', label: '종목을 선택해 주세요', step: 'sport', isSatisfied: (ctx) => Boolean(ctx.sportId) },
  { field: 'title', label: '매치 제목을 입력해 주세요', step: 'info', isSatisfied: (ctx) => Boolean(ctx.draft.title.trim()) },
  // 입력칸은 글자 수를 세어 보여 줄 뿐 막지 않는다(서버 셈법은 네이티브 maxLength 와 달라서) — 넘으면 이 규칙이 이 단계에서 막는다.
  { field: 'title', label: `제목은 ${TEAM_MATCH_TEXT_LIMITS.title}자 이내로 적어 주세요`, step: 'info', isSatisfied: (ctx) => submittedTextLength(ctx.draft.title) <= TEAM_MATCH_TEXT_LIMITS.title },
  { field: 'description', label: `설명은 ${TEAM_MATCH_TEXT_LIMITS.description}자 이내로 적어 주세요`, step: 'info', isSatisfied: (ctx) => submittedTextLength(ctx.draft.description) <= TEAM_MATCH_TEXT_LIMITS.description },
  { field: 'grade', label: '실력등급을 다시 선택해 주세요', step: 'condition', isSatisfied: (ctx) => parseTeamMatchLevelRange(ctx.draft.grade) !== null },
  { field: 'cost', label: '총비용은 0원 이상의 정수로 입력해 주세요', step: 'condition', isSatisfied: (ctx) => ctx.draft.cost === null || isWonAmount(ctx.draft.cost) },
  { field: 'opponentCost', label: '상대팀 부담금은 0원 이상의 정수로 입력해 주세요', step: 'condition', isSatisfied: (ctx) => ctx.draft.opponentCost === null || isWonAmount(ctx.draft.opponentCost) },
  { field: 'opponentCost', label: '상대팀 부담금은 총비용보다 클 수 없어요', step: 'condition', isSatisfied: (ctx) => ctx.draft.cost === null || ctx.draft.opponentCost === null || ctx.draft.opponentCost <= ctx.draft.cost },
  { field: 'rules', label: '경기 규칙을 확인해 주세요', step: 'rules', isSatisfied: (ctx) => {
    const rules = ctx.draft.rules;
    if (!ctx.requireRules && !rules) return true;
    return ruleDraftMatches(rules, ctx.hostTeamId, ctx.sportId) && rules?.confirmed === true
      && (rules.mode === 'default' || validTeamMatchPeriods(rules.periods));
  } },
  // 팀 파울 기준은 선택값이다 — 비워 두는 것(기본 5개)이 정상이고, 입력했는데 범위 밖일 때만 막는다.
  { field: 'teamFoulThreshold', label: TEAM_FOUL_THRESHOLD_ERROR, step: 'rules', isSatisfied: (ctx) => parseTeamFoulThresholdInput(ctx.draft.teamFoulThreshold ?? '') !== 'invalid' },
  { field: 'regionId', label: '지역을 선택해 주세요', step: 'place-time', isSatisfied: (ctx) => Boolean(ctx.regionId) },
  { field: 'place', label: '장소를 골라 주세요', step: 'place-time', isSatisfied: (ctx) => Boolean(ctx.draft.place?.name.trim()) },
  { field: 'date', label: '날짜를 입력해 주세요', step: 'place-time', isSatisfied: (ctx) => Boolean(ctx.draft.date) },
  { field: 'startTime', label: '시작 시간을 입력해 주세요', step: 'place-time', isSatisfied: (ctx) => Boolean(ctx.draft.startTime) },
  // 마감일·마감시간은 "둘 다 비움(마감 없음)" 또는 "둘 다 채움" 두 상태만 유효하다.
  // 한쪽만 채우면 parseDeadlineAt이 null을 반환해 deadlineAt=null(마감 없음)로 조용히
  // 저장되는데, 호스트는 방금 고른 날짜/시간이 반영됐다고 믿는다 — 결측 필드로 명시 안내한다.
  // (개인 매치 쪽 matches.validation.ts 와 같은 규칙 — 같은 결함이 양쪽에 있었다.)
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
  {
    field: 'endTime', label: '종료 시간도 입력해 주세요', step: 'place-time',
    isSatisfied: (ctx) => !ctx.draft.endDate || Boolean(ctx.draft.endTime),
  },
];

export function getTeamMatchMissingFields(ctx: TeamMatchValidationContext): TeamMatchMissingField[] {
  const missing: TeamMatchMissingField[] = RULES.filter((rule) => !rule.isSatisfied(ctx)).map(({ field, label, step }) => ({ field, label, step }));
  const d = ctx.draft;
  if (d.date && d.startTime && !parseStartsAt(d)) {
    missing.push({ field: 'date', label: '날짜를 확인해 주세요', step: 'place-time' });
  }
  // 원문을 넘긴다 — "입력 안 함"과 "입력했는데 해석 불가"를 teamMatchDateErrors 가 가른다.
  const errors = teamMatchDateErrors({
    startsAt: d.date && d.startTime ? `${d.date}T${d.startTime}` : '',
    endsAt: d.endTime ? `${d.endDate || d.date}T${d.endTime}` : null,
    deadlineAt: d.deadlineDate && d.deadlineTime ? `${d.deadlineDate}T${d.deadlineTime}` : null,
    existingDeadlineAt: ctx.existingDeadlineAt,
  });
  const fields = { startsAt: 'startTime', endsAt: 'endTime', deadlineAt: 'deadlineTime' } as const;
  for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
    if (errors[key]) missing.push({ field: fields[key], label: errors[key], step: 'place-time' });
  }
  return missing;
}

/** RULES에서 특정 필드의 (첫) label/step을 찾는다 — 결측 필드 안내 문구를 한 곳에서만 관리. */
function missingFieldFor(field: TeamMatchFieldKey): TeamMatchMissingField {
  const rule = RULES.find((r) => r.field === field);
  if (!rule) throw new Error(`No validation rule registered for field: ${field}`);
  return { field: rule.field, label: rule.label, step: rule.step };
}

/** 특정 스텝에 속한 필드만 골라 field → 문구 맵으로 변환한다(CreateField의 error prop에 바로 꽂는 용도). */
export function getTeamMatchStepErrors(ctx: TeamMatchValidationContext, step: TeamMatchCreateStep): Partial<Record<TeamMatchFieldKey, string>> {
  const errors: Partial<Record<TeamMatchFieldKey, string>> = {};
  for (const missing of getTeamMatchMissingFields(ctx)) {
    if (missing.step === step && !errors[missing.field]) errors[missing.field] = missing.label;
  }
  return errors;
}

/** edit 모드처럼 스텝 구분 없이 한 화면에 모든 필드가 있을 때 쓰는 평탄화된 맵. */
export function toFieldErrorMap(missing: TeamMatchMissingField[]): Partial<Record<TeamMatchFieldKey, string>> {
  const errors: Partial<Record<TeamMatchFieldKey, string>> = {};
  for (const item of missing) {
    if (!errors[item.field]) errors[item.field] = item.label;
  }
  return errors;
}

/** draftFromTeamMatchEdit(team-matches-create-client.tsx)와 payload 빌더가 공유하는 성별 조건 정규화. */
export function normalizeGenderRule(value?: string | null) {
  if (value === '남' || value === '여') return value;
  return defaultGenderRule;
}

export type TeamMatchPayloadResult =
  | { payload: V1TeamMatchMutationPayload; missingFields?: undefined }
  | { payload?: undefined; missingFields: TeamMatchMissingField[] };

export function buildTeamMatchPayloadResult(draft: TeamMatchDraft, hostTeamId: string, sportId: string, regionId: string, existingDeadlineAt?: string | null, requireRules = false, existingCostNote?: string | null): TeamMatchPayloadResult {
  const ctx: TeamMatchValidationContext = { hostTeamId, sportId, regionId, draft, existingDeadlineAt, requireRules };
  const missingFields = getTeamMatchMissingFields(ctx);
  if (missingFields.length > 0) return { missingFields };
  const levelRange = parseTeamMatchLevelRange(draft.grade);
  if (!levelRange) return { missingFields: [missingFieldFor('grade')] };

  const startsAt = parseStartsAt(draft);
  if (!startsAt) {
    // RULES의 'date'/'startTime' 존재 검사(빈 문자열 아님)는 통과했지만 실제로는
    // new Date(...)가 실패하는 값 — 예: localStorage에서 복원된 손상된 draft.
    // 단언 후 크래시 대신 결측 필드로 되돌려 상위 UI가 그 스텝으로 안내하게 한다.
    return { missingFields: [missingFieldFor('date'), missingFieldFor('startTime')] };
  }
  // 입력했는데 해석되지 않는 종료·마감은 null(입력 안 함)로 보내지 않고 결측 필드로 되돌린다.
  const endsAt = parseEndsAt(draft);
  if (draft.endTime && !endsAt) return { missingFields: [missingFieldFor('endTime')] };
  const deadlineAt = parseDeadlineAt(draft);
  if (draft.deadlineDate && draft.deadlineTime && !deadlineAt) return { missingFields: [missingFieldFor('deadlineTime')] };

  // 금액을 안 건드렸으면 저장된 글을 그대로 보낸다 — 다시 조립하면 자유 입력 글이 사라진다.
  const savedCosts = parseCostNote(existingCostNote);
  const costUntouched = draft.cost === savedCosts.cost && draft.opponentCost === savedCosts.opponentCost;

  return {
    payload: {
      hostTeamId,
      sportId,
      regionId,
      title: draft.title.trim(),
      description: draft.description.trim() || null,
      startsAt,
      endsAt,
      deadlineAt,
      imageUrl: draft.imageUrl.trim() || null,
      listImageUrl: draft.listImageUrl?.trim() || null,
      ...toMatchPlacePayload(draft.place),
      costNote: costUntouched ? existingCostNote ?? null : formatCostNote(draft),
      // rulesText는 더 이상 쓰기 대상이 아니다 — 경기조건은 matchFormat/matchStyle/uniformColor
      // 구조화 컬럼으로만 쓴다(team-matches-create-client.tsx의 원래 buildTeamMatchMutationPayload
      // 설계를 그대로 따른다 — 위저드 단계 게이팅 리팩터로 이 파일에 옮겨오며 함께 이관).
      rulesText: null,
      ...(draft.rules?.mode === 'custom' && draft.rules.periods ? { periods: draft.rules.periods.map(({ durationMinutes }) => ({ durationMinutes })) } : {}),
      // 빈칸 = null(기본값 5개). 잘못된 값은 위 결측 검사가 먼저 막으므로 여기까지 오지 않는다.
      teamFoulThreshold: (() => {
        const parsed = parseTeamFoulThresholdInput(draft.teamFoulThreshold ?? '');
        return parsed === 'invalid' ? null : parsed;
      })(),
      ...levelRange,
      genderRule: normalizeGenderRule(draft.gender),
      matchFormat: draft.format.trim() || null,
      matchStyle: draft.style.map((item) => item.trim()).filter(Boolean),
      uniformColor: draft.uniform.trim() || null,
    },
  };
}

/** CreateProgress 배지: 각 스텝이 자기 필수 필드를 전부 채웠는지(필수 필드가 없는 스텝은 항상 완료). */
export function getCompleteTeamMatchSteps(ctx: TeamMatchValidationContext, steps: TeamMatchCreateStep[]): TeamMatchCreateStep[] {
  const missingSteps = new Set(getTeamMatchMissingFields(ctx).map((item) => item.step));
  return steps.filter((step) => !missingSteps.has(step));
}

/** steps를 순서대로 검사해 결측 필드가 있는 첫 스텝을 반환한다(없으면 null).
 * 진행 표시줄 클릭 이동에서 target 이전 스텝이 전부 유효한지 판정할 때 쓴다. */
export function firstIncompleteTeamMatchStep(
  ctx: TeamMatchValidationContext,
  steps: TeamMatchCreateStep[],
): TeamMatchCreateStep | null {
  const missingSteps = new Set(getTeamMatchMissingFields(ctx).map((item) => item.step));
  return steps.find((step) => missingSteps.has(step)) ?? null;
}
