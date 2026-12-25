'use client';

import { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AlertBanner, Card, EmptyState } from '@/components/v1-ui/primitives';
import { EligibilityCriteriaHelp } from '@/components/tournaments/player-eligibility';
import { v1Get } from '@/lib/api-client';
import { josa } from '@/lib/korean';
import { v1Keys } from '@/lib/query-keys';
import { normalizeBirthDateForInput, normalizeProfileText } from '@/lib/roster-birth-date';
import { PLAYER_ELIGIBILITY_LABEL, rosterGenderLabel, teamRoleLabel } from '@/lib/v1-status-labels';
import type { V1PlayerEligibilityStatus, V1TeamMembersPage, V1TournamentGenderCategory } from '@/types/api';

function eligibilityLabel(status: V1PlayerEligibilityStatus): string {
  return PLAYER_ELIGIBILITY_LABEL[status] ?? '알 수 없음';
}

/* ── Add player form ── */

type AddPlayerFormState = {
  userId: string;
  realName: string;
  birthDate: string;
  phone: string;
  /** 등번호. 문자열로 들고 있다가 보낼 때만 숫자로 바꾼다 — 빈 값과 `0` 을 구분해야 한다. */
  jerseyNumber: string;
  goalkeeper: boolean;
  eligibilityStatus: V1PlayerEligibilityStatus;
};

const EMPTY_FORM: AddPlayerFormState = {
  userId: '',
  realName: '',
  birthDate: '',
  phone: '',
  jerseyNumber: '',
  goalkeeper: false,
  eligibilityStatus: 'non_pro',
};

const EMPTY_TEAM_MEMBERS_PAGE: V1TeamMembersPage = {
  items: [],
  summary: {
    ownerCount: 0,
    managerCount: 0,
    memberCount: 0,
  },
  viewerRole: 'member',
  membersVisibilityEnabled: false,
  pageInfo: {
    nextCursor: null,
    hasNext: false,
  },
};

function normalizeTeamMembersPage(page: V1TeamMembersPage | undefined | null): V1TeamMembersPage {
  if (!page || !Array.isArray(page.items) || !page.pageInfo) {
    return EMPTY_TEAM_MEMBERS_PAGE;
  }
  return page;
}

/** Loose YYYY-MM-DD validation (accepts partial input, blocks obviously wrong strings) */
function isValidBirthDate(v: string): boolean {
  if (!v) return true; // optional field — empty is valid
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

/** 대회 성별 구분이 요구하는 선수 성별. 서버 genderRequiredByCategory와 동일 판정. */
function genderRequiredByCategory(
  category: V1TournamentGenderCategory | null | undefined,
): 'male' | 'female' | null {
  return category === 'male' || category === 'female' ? category : null;
}

type MemberIneligibility = {
  /** 드롭다운 옵션 뒤에 붙는 짧은 사유. */
  listReason: string;
  /** 선택 시 보여줄 상세 안내. */
  message: string;
};

/**
 * 이 팀원을 지금 명단에 추가할 수 있는가 — 서버 `evaluateRosterCandidate`(tournament-players.service.ts)의
 * 프로필·성별 판정을 프론트에서도 같은 기준으로 미리 계산한다.
 *
 * 감사 finding #49(2026-08): 이 화면이 실명·생년월일·휴대폰만 보고 "선택 가능"으로 표시해,
 * 여성부 대회의 남성 팀원·mixed 대회의 성별 미등록 팀원이 눌러 봐야 400을 받았다. 어드민 후보
 * 목록(listEligiblePlayersForAdmin)은 이미 같은 함수로 사유를 미리 계산해 주는데 팀 경로만
 * 빠져 있었다 — 여기서 그 간극을 메운다.
 *
 * 휴대폰 본인인증 여부(phoneVerifiedAt)는 이 화면이 쓰는 `GET /teams/:id/members` 응답에
 * 아직 없어(팀 멤버 조회 서비스는 이 배치 담당 파일이 아니다) 프론트에서 판정할 수 없다 —
 * 그 항목은 여전히 서버 제출 시 400 `PLAYER_PHONE_NOT_VERIFIED`가 최종 방어선이다.
 */
export function getMemberIneligibility(
  member: { realName?: unknown; birthDate?: unknown; phone?: unknown; gender?: 'male' | 'female' | null },
  genderCategory: V1TournamentGenderCategory | null | undefined,
): MemberIneligibility | null {
  const requiresAnyGender = genderCategory === 'mixed';
  const missing = [
    !normalizeProfileText(member.realName) ? '실명' : null,
    !normalizeBirthDateForInput(member.birthDate) ? '생년월일' : null,
    !normalizeProfileText(member.phone) ? '휴대폰 번호' : null,
    requiresAnyGender && !member.gender ? '성별' : null,
  ].filter((v): v is string => v !== null);
  if (missing.length > 0) {
    // 서버(evaluateRosterCandidate)와 같은 말 — 빠진 칸과, 그 칸은 팀원 본인이 채운다는 것을 함께 알린다.
    const fields = missing.join('·');
    return {
      listReason: `${fields} 미입력`,
      message: `이 팀원의 프로필에 ${josa(fields, ['이', '가'])} 없어 선수로 등록할 수 없어요. 팀원에게 마이 > 설정 > 프로필 수정에서 입력해 달라고 요청해 주세요.`,
    };
  }
  const requiredGender = genderRequiredByCategory(genderCategory);
  if (requiredGender && member.gender !== requiredGender) {
    return requiredGender === 'male'
      ? { listReason: '남성부 대회예요', message: '남성부 대회에는 남성 팀원만 등록할 수 있어요.' }
      : { listReason: '여성부 대회예요', message: '여성부 대회에는 여성 팀원만 등록할 수 있어요.' };
  }
  return null;
}

function isRegisterableMember(
  member: { realName?: unknown; birthDate?: unknown; phone?: unknown; gender?: 'male' | 'female' | null },
  genderCategory: V1TournamentGenderCategory | null | undefined,
) {
  return getMemberIneligibility(member, genderCategory) === null;
}

function isRegisterableForm(form: AddPlayerFormState) {
  return Boolean(form.realName.trim() && form.birthDate.trim() && form.phone.trim());
}

/** 제출 버튼 위에 알려 줄 "아직 비어 있는 필수 항목" — canSubmit 이 이미 보는 값에서 그대로 뽑는다. */
function remainingRequiredLabels(form: AddPlayerFormState): string[] {
  const missing: string[] = [];
  if (!form.userId.trim()) missing.push('팀원 선택');
  if (!form.realName.trim()) missing.push('실명');
  if (!form.birthDate.trim()) missing.push('생년월일');
  if (!form.phone.trim()) missing.push('휴대폰 번호');
  return missing;
}

function memberMissingReason(
  member: { realName?: unknown; birthDate?: unknown; phone?: unknown; gender?: 'male' | 'female' | null },
  genderCategory: V1TournamentGenderCategory | null | undefined,
): string {
  return getMemberIneligibility(member, genderCategory)?.listReason ?? '';
}

export function AddPlayerForm({
  formId,
  teamId,
  genderCategory,
  onSubmit,
  onRemove,
  registeredUserIds,
  isSubmitting,
  error,
  footerSlot,
}: {
  formId: string;
  teamId: string;
  /** 명단 추가 자격(성별 구분) 판정에 쓴다 — getMemberIneligibility 참조. */
  genderCategory: V1TournamentGenderCategory | null;
  onSubmit: (data: AddPlayerFormState) => void;
  onRemove: () => void;
  registeredUserIds: Set<string>;
  isSubmitting: boolean;
  error: string | null;
  /** 제출 버튼이 들어갈 화면 하단 고정 영역. 스크롤 영역 밖이라 입력칸을 덮지 않는다. */
  footerSlot: HTMLElement | null;
}) {
  const [form, setForm] = useState<AddPlayerFormState>(EMPTY_FORM);
  const [memberQuery, setMemberQuery] = useState('');

  // ROSTER-004: cursor-paginated team member fetch so 50+ member teams work.
  // useInfiniteQuery accumulates all loaded pages; "더 보기" fetches the next page.
  const {
    data: membersPages,
    isLoading: membersLoading,
    isError: membersError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: [...v1Keys.team(teamId), 'members', { limit: 50 }] as const,
    queryFn: ({ pageParam }) =>
      v1Get<V1TeamMembersPage | undefined>(`/teams/${teamId}/members`, {
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }).then(normalizeTeamMembersPage),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage?.pageInfo?.hasNext ? lastPage.pageInfo.nextCursor : undefined,
    enabled: Boolean(teamId),
  });

  const members = useMemo(
    () => membersPages?.pages.flatMap((p) => normalizeTeamMembersPage(p).items) ?? [],
    [membersPages],
  );
  const unavailableMembers = useMemo(
    () => members.filter((member) => !isRegisterableMember(member, genderCategory)),
    [members, genderCategory],
  );
  // ROSTER P2-8: 팀원이 많은 팀(8명 이상)에서만 검색으로 select 옵션을 좁힌다.
  const showMemberSearch = members.length >= 8;
  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => m.displayName.toLowerCase().includes(q));
  }, [members, memberQuery]);

  function patch(partial: Partial<AddPlayerFormState>) {
    setForm((prev) => ({ ...prev, ...partial }));
  }

  /** When a member is chosen from the dropdown, pre-fill profile snapshots returned by the API. */
  function handleMemberChange(userId: string) {
    const member = members.find((m) => m.userId === userId);
    patch({
      userId,
      realName: normalizeProfileText(member?.realName) || normalizeProfileText(member?.displayName),
      birthDate: normalizeBirthDateForInput(member?.birthDate),
      phone: normalizeProfileText(member?.phone),
    });
  }

  const birthDateValid = isValidBirthDate(form.birthDate);
  const selectedAlreadyRegistered = form.userId ? registeredUserIds.has(form.userId) : false;
  const selectedMember = form.userId ? members.find((m) => m.userId === form.userId) : undefined;
  // 폼 입력값(form.realName/birthDate/phone)만으론 성별을 판정할 수 없다 — 선택된 팀원의
  // 원본 프로필로 다시 계산한다(핸드메이드 오버라이드가 없는 한 form 값은 이 값을 그대로 복사한 것).
  const selectedIneligibility = selectedMember
    ? getMemberIneligibility(selectedMember, genderCategory)
    : null;
  const canSubmit =
    form.userId.trim().length > 0 &&
    isRegisterableForm(form) &&
    birthDateValid &&
    !selectedAlreadyRegistered &&
    selectedIneligibility === null;
  const remainingRequired = remainingRequiredLabels(form);
  const selectedMemberMissing = form.userId ? selectedIneligibility !== null : false;
  const memberFieldId = `${formId}-member`;
  const realNameFieldId = `${formId}-realname`;
  const birthDateFieldId = `${formId}-birthdate`;
  const phoneFieldId = `${formId}-phone`;
  const eligibilityFieldId = `${formId}-eligibility`;
  const jerseyFieldId = `${formId}-jersey`;
  // 팀 고정 등번호는 힌트로만 쓴다(A3) — 자동 채움 아님.
  const memberJerseyNumber = selectedMember?.jerseyNumber ?? null;
  // 팀원이 아예 없으면 아래 실명·생년월일·휴대폰 필드는 전부 채울 값이 없는 빈 폼이라
  // 제출도 불가능하다(canSubmit이 form.userId를 요구). 크리플드 폼을 보여주는 대신
  // 폼 전체를 "먼저 멤버를 추가하라" 안내로 대체한다.
  const noMembers = !membersLoading && !membersError && members.length === 0;

  /* #7a: Neutral solid card — no blue tint. Blue reserved for focus/active states only. */
  return (
    <Card pad={16} style={{ border: '1px solid var(--grey200)', background: 'var(--surface)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16 }}>
        <div className="tm-text-label" style={{ color: 'var(--text-strong)', fontWeight: 700 }}>
          새 선수 정보
        </div>
        <button
          type="button"
          className="tm-btn tm-btn-sm tm-btn-neutral"
          style={{ minWidth: 44, padding: '0 12px' }}
          onClick={onRemove}
          disabled={isSubmitting}
          aria-label="선수 추가 칸 닫기"
        >
          닫기
        </button>
      </div>

      {noMembers ? (
        <EmptyState
          illustration={{ name: 'auth-welcome' }}
          title="팀원이 없어요"
          sub="먼저 팀에 멤버를 추가한 뒤 명단에 올릴 수 있어요."
          cta={teamId ? '멤버 관리' : undefined}
          ctaHref={teamId ? `/teams/${teamId}/members` : undefined}
        />
      ) : (
      <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Team member picker — replaces raw userId text input */}
        <FormField id={memberFieldId} label="팀원 선택" required>
          {membersLoading ? (
            <div
              className="tm-input"
              style={{ color: 'var(--text-muted)', display: 'flex', alignItems: 'center', minHeight: 44 }}
              aria-busy="true"
            >
              팀원 목록 불러오는 중…
            </div>
          ) : membersError ? (
            <div
              className="tm-input"
              style={{ color: 'var(--red700)', display: 'flex', alignItems: 'center', minHeight: 44 }}
            >
              팀원 목록을 불러오지 못했어요.
            </div>
          ) : (
            <>
              {showMemberSearch ? (
                <input
                  type="text"
                  value={memberQuery}
                  onChange={(e) => setMemberQuery(e.target.value)}
                  placeholder="이름으로 검색"
                  aria-label="팀원 이름 검색"
                  className="tm-input"
                  style={{ minHeight: 44, marginBottom: 8 }}
                />
              ) : null}
              {unavailableMembers.length > 0 ? (
                <p className="tm-text-micro" style={{ color: 'var(--text-muted)', margin: '0 0 8px' }}>
                  {genderCategory === 'mixed'
                    ? '프로필(실명·생년월일·휴대폰·성별)이 완성되고 대회 성별 구분에 맞는 팀원만 명단에 올릴 수 있어요. 팀원에게 프로필 완성을 요청해 주세요.'
                    : genderCategory === 'male' || genderCategory === 'female'
                      ? `프로필(실명·생년월일·휴대폰)이 완성된 ${genderCategory === 'male' ? '남성' : '여성'} 팀원만 명단에 올릴 수 있어요. 팀원에게 프로필 완성을 요청해 주세요.`
                      : '프로필(실명·생년월일·휴대폰)이 완성된 팀원만 명단에 올릴 수 있어요. 팀원에게 프로필 완성을 요청해 주세요.'}
                </p>
              ) : null}
              <select
                id={memberFieldId}
                value={form.userId}
                onChange={(e) => handleMemberChange(e.target.value)}
                className="tm-input"
                style={{ minHeight: 44 }}
                aria-required="true"
              >
                <option value="">팀원을 선택해 주세요</option>
                {filteredMembers.map((m) => {
                  const registerable = isRegisterableMember(m, genderCategory);
                  const alreadyRegistered = registeredUserIds.has(m.userId);
                  const disabled = !registerable || alreadyRegistered;
                  const suffix = alreadyRegistered
                    ? ' - 이미 등록됨'
                    : registerable
                      ? ''
                      : ` - ${memberMissingReason(m, genderCategory)}`;
                  return (
                    <option key={m.userId} value={m.userId} disabled={disabled}>
                      {m.displayName} ({teamRoleLabel(m.role)})
                      {suffix}
                    </option>
                  );
                })}
              </select>
              {selectedMemberMissing && selectedIneligibility ? (
                <p className="tm-text-micro" role="alert" style={{ color: 'var(--red700)', margin: '8px 0 0' }}>
                  {selectedIneligibility.message}
                </p>
              ) : null}
              {selectedAlreadyRegistered ? (
                <p className="tm-text-micro" role="alert" style={{ color: 'var(--red700)', margin: '8px 0 0' }}>
                  이미 명단에 등록된 선수예요.
                </p>
              ) : null}
              {unavailableMembers.length > 0 ? (
                <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                  {unavailableMembers.map((m) => (
                    <div key={m.userId} className="tm-text-micro" style={{ color: 'var(--text-muted)' }}>
                      {josa(m.displayName, ['은', '는'])} {josa(memberMissingReason(m, genderCategory), ['으로', '로'])} 표시돼요.
                    </div>
                  ))}
                </div>
              ) : null}
              {hasNextPage ? (
                <button
                  type="button"
                  className="tm-btn tm-btn-sm tm-btn-neutral"
                  style={{ marginTop: 8, width: '100%', minHeight: 44 }}
                  onClick={() => void fetchNextPage()}
                  disabled={isFetchingNextPage}
                >
                  {isFetchingNextPage ? '불러오는 중…' : `더 불러오기 (지금까지 ${members.length}명)`}
                </button>
              ) : null}
            </>
          )}
        </FormField>

        {/* Selected member profile fields are read-only snapshots for tournament roster registration. */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <FormField id={realNameFieldId} label="실명" required>
          <input
            id={realNameFieldId}
            type="text"
            value={form.realName}
            placeholder="홍길동"
            maxLength={40}
            className="tm-input"
            aria-required="true"
            readOnly
          />
        </FormField>

        <FormField id={`${formId}-gender`} label="성별" hint="팀원 프로필의 성별이 자동으로 표시돼요.">
          <input
            id={`${formId}-gender`}
            className="tm-input"
            value={selectedMember ? rosterGenderLabel(selectedMember.gender) : ''}
            placeholder="팀원을 선택해 주세요"
            readOnly
          />
        </FormField>

        <FormField
          id={birthDateFieldId}
          label="생년월일"
          required
          hint="팀원 선택 시 자동으로 조회돼요."
        >
          <input
            id={birthDateFieldId}
            type="text"
            inputMode="numeric"
            value={form.birthDate}
            placeholder="예: 1995-03-21"
            maxLength={10}
            className="tm-input"
            style={{ fontFamily: 'var(--font-pretendard)' }}
            readOnly
          />
        </FormField>

        <FormField id={phoneFieldId} label="휴대폰 번호" required hint="팀원 선택 시 자동으로 조회돼요.">
          <input
            id={phoneFieldId}
            type="tel"
            value={form.phone}
            placeholder="01012345678"
            maxLength={20}
            className="tm-input"
            aria-required="true"
            readOnly
          />
        </FormField>
        </div>

        {/* 정본 §3 "명단은 등번호와 이름". **선택 입력**이라 비워도 등록된다.
            팀 고정 등번호는 **자동으로 채우지 않고 힌트로만** 보여준다(마스터 확정 A3) —
            자동 채움은 "팀 번호 = 대회 번호" 라는 오해를 만들고, 두 번호를 분리한 A안의
            취지를 화면이 되돌린다. 같게 쓸지는 사람이 고른다. */}
        <FormField
          id={jerseyFieldId}
          label="등번호"
          hint={
            typeof memberJerseyNumber === 'number'
              ? `선택 입력이에요. 이 팀원의 팀 등번호는 ${memberJerseyNumber}번이에요.`
              : '선택 입력이에요. 0~99 사이 숫자를 쓸 수 있어요.'
          }
        >
          {/* **`type="number"` 가 아니라 `text` 다.** `type="number"` 입력에 `e`·`-`·`.` 를
              넣으면 브라우저가 그것을 `badInput` 으로 보고 **`el.value` 를 빈 문자열로**
              준다 — 화면에는 `e` 가 보이는데 코드가 받는 값은 `''` 이라, "번호 없는 선수"
              로 조용히 통과한다(2026-09-04 alpha 실측: `e` 입력 → 201, `jerseyNumber: null`).
              `1e2`·`100` 은 값이 비지 않아 걸리는데 이것만 빠져나갔다.
              `text` 로 두면 사용자가 친 글자가 그대로 오고 `parseJerseyInput` 이 판정한다 —
              같은 폼의 생년월일도 같은 이유로 `text` + `inputMode="numeric"` 이다. */}
          <input
            id={jerseyFieldId}
            type="text"
            inputMode="numeric"
            maxLength={2}
            value={form.jerseyNumber}
            onChange={(event) => patch({ jerseyNumber: event.target.value })}
            placeholder="예: 7"
            className="tm-input"
            style={{ fontFamily: 'var(--font-pretendard)' }}
          />
        </FormField>

        <label htmlFor={`${formId}-goalkeeper`} className="tm-text-caption" style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, color: 'var(--text-strong)' }}>
          <input
            id={`${formId}-goalkeeper`}
            type="checkbox"
            checked={form.goalkeeper}
            onChange={(event) => patch({ goalkeeper: event.target.checked })}
            disabled={isSubmitting}
          />
          골키퍼(GK)로 등록해요
        </label>

        <FormField id={eligibilityFieldId} label="선출 여부" labelId={`${eligibilityFieldId}-label`}>
          <div role="radiogroup" aria-labelledby={`${eligibilityFieldId}-label`} style={{ display: 'flex', gap: 12 }}>
            {(['non_pro', 'pro'] as const).map((val) => {
              const selected = form.eligibilityStatus === val;
              return (
                <label
                  key={val}
                  htmlFor={`${eligibilityFieldId}-${val}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', minHeight: 44 }}
                >
                  {/* sr-only native radio — keyboard + screen reader accessible */}
                  <input
                    id={`${eligibilityFieldId}-${val}`}
                    type="radio"
                    name={eligibilityFieldId}
                    value={val}
                    checked={selected}
                    onChange={() => patch({ eligibilityStatus: val })}
                    className="sr-only"
                  />
                  {/* Themed circular indicator — matches PaymentMethodRadio pattern */}
                  <span
                    aria-hidden="true"
                    style={{
                      flexShrink: 0,
                      width: 22,
                      height: 22,
                      borderRadius: 'var(--radius-circle)',
                      border: selected ? '2px solid var(--blue500)' : '1px solid var(--grey200)',
                      background: selected ? 'var(--blue500)' : 'var(--bg)',
                      display: 'grid',
                      placeItems: 'center',
                      transition: 'border-color 0.15s, background 0.15s',
                    }}
                  >
                    {selected && (
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 'var(--radius-circle)',
                          background: 'var(--static-white)',
                          display: 'block',
                        }}
                      />
                    )}
                  </span>
                  <span className="tm-text-body" style={{ color: 'var(--text-strong)' }}>
                    {eligibilityLabel(val)}
                  </span>
                </label>
              );
            })}
          </div>
          <EligibilityCriteriaHelp />
        </FormField>
      </div>

      {error ? (
        <div style={{ marginTop: 12 }}>
          <AlertBanner message={error} />
        </div>
      ) : null}

      {footerSlot
        ? createPortal(
            <>
              {/* 비활성 이유를 버튼 바로 위에서 알려 준다. 이미 등록된 팀원은 선택지에서 막히고 출전 자격 미달은
                  팀원 칸이 이유를 말한다. 그 밖의 경우(프로필 생년월일 형식 불일치 등)는 여기서 점검만 안내한다. */}
              <p className="tm-text-caption" style={{ margin: '0 0 8px', color: 'var(--text-muted)' }} aria-live="polite">
                {remainingRequired.length > 0
                  ? `필수 항목 ${remainingRequired.length}개가 남았어요 · ${remainingRequired.join(', ')}`
                  : !canSubmit
                    ? '입력한 내용을 한 번 더 확인해 주세요.'
                    : '모두 입력했어요.'}
              </p>
              <button
                type="button"
                className="tm-btn tm-btn-md tm-btn-primary tm-btn-block"
                style={{ minHeight: 44 }}
                disabled={!canSubmit || isSubmitting}
                onClick={() => onSubmit(form)}
              >
                {isSubmitting ? '등록 중…' : '선수 등록'}
              </button>
            </>,
            footerSlot,
          )
        : null}
      </>
      )}
    </Card>
  );
}


function FormField({
  id,
  label,
  required,
  hint,
  children,
  labelId,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
  /** Optional id for the label element, used when the child is a radiogroup that needs aria-labelledby. */
  labelId?: string;
}) {
  return (
    <div>
      <label
        id={labelId}
        htmlFor={id}
        className="tm-text-caption"
        style={{ color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}
      >
        {label}
        {required ? (
          <span style={{ color: 'var(--red700)', marginLeft: 2 }}>*</span>
        ) : null}
      </label>
      {children}
      {hint ? (
        <p className="tm-text-micro" style={{ color: 'var(--text-muted)', marginTop: 4 }}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
