'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { EmptyState, ErrorState, TextField } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { useV1StartTeamDues, useV1TeamDues, useV1TeamMembers } from '@/hooks/use-v1-api';
import { extractErrorMessage, extractErrorMessageUnlessGated } from '@/lib/error-message';
import { toKstDateString } from '@/lib/kst-calendar';
import type { V1StartTeamDuesPayload, V1TeamDuesOverview } from '@/types/api';

/** 서버 DTO 와 같은 범위 — 어긋나면 400 이 나므로 화면에서 먼저 막는다. */
const MAX_MONTHLY_AMOUNT = 10_000_000;
const MAX_OPENING_BALANCE = 1_000_000_000;
const ACCOUNT_NUMBER_PATTERN = /^[0-9][0-9-]{4,28}[0-9]$/;

/** 납부일은 1~28일과 말일(31)만 고른다 — 29·30일은 2월에 없어 「말일」이 더 정확하다. */
const DUE_DAY_OPTIONS = [...Array.from({ length: 28 }, (_, i) => i + 1), 31];

const BANK_SUGGESTIONS = [
  '카카오뱅크', '토스뱅크', '케이뱅크', 'KB국민은행', '신한은행', '우리은행', '하나은행', 'NH농협은행', 'IBK기업은행',
  '새마을금고', '신협', '우체국', 'SC제일은행', '수협은행', '부산은행', '경남은행', '광주은행', '전북은행', '제주은행', 'iM뱅크',
];

type FieldKey = 'monthlyAmount' | 'bankName' | 'accountNumber' | 'accountHolder' | 'openingBalance';
type Draft = {
  monthlyAmount: string;
  dueDay: number;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  openingBalance: string;
  treasurerUserId: string;
};

function digitsOnly(value: string, maxLength: number) {
  return value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, maxLength);
}

function withCommas(digits: string) {
  return digits ? Number(digits).toLocaleString('ko-KR') : '';
}

/** 화면 값 → 서버 본문. 틀린 칸이 있으면 칸별 안내를 돌려준다. */
export function buildStartDuesPayload(draft: Draft): { payload: V1StartTeamDuesPayload } | { errors: Partial<Record<FieldKey, string>> } {
  const errors: Partial<Record<FieldKey, string>> = {};
  const monthlyAmount = Number(draft.monthlyAmount || 0);
  if (monthlyAmount < 1) errors.monthlyAmount = '월 회비를 적어 주세요.';
  else if (monthlyAmount > MAX_MONTHLY_AMOUNT) errors.monthlyAmount = '월 회비는 1,000만 원까지 적을 수 있어요.';
  const bankName = draft.bankName.trim();
  if (!bankName) errors.bankName = '은행을 적어 주세요.';
  const accountNumber = draft.accountNumber.trim();
  if (!accountNumber) errors.accountNumber = '계좌번호를 적어 주세요.';
  else if (!ACCOUNT_NUMBER_PATTERN.test(accountNumber)) errors.accountNumber = '계좌번호는 숫자와 -만 적어 주세요.';
  const accountHolder = draft.accountHolder.trim();
  if (!accountHolder) errors.accountHolder = '예금주를 적어 주세요.';
  // 비워 두면 0원으로 시작한다 — 새 통장으로 시작하는 팀이 흔하다.
  const openingBalance = Number(draft.openingBalance || 0);
  if (openingBalance > MAX_OPENING_BALANCE) errors.openingBalance = '잔액은 10억 원까지 적을 수 있어요.';
  if (Object.keys(errors).length > 0) return { errors };
  return {
    payload: {
      monthlyAmount,
      dueDay: draft.dueDay,
      bankName,
      accountNumber,
      accountHolder,
      openingBalance,
      treasurerUserId: draft.treasurerUserId || null,
    },
  };
}

/** `/teams/:id/dues/start` — 팀장이 한 화면 네 칸으로 회비 관리를 시작한다(2026-12-07 사용자 확정 시안). */
export function TeamDuesStartPageClient({ teamId }: { teamId: string }) {
  const dues = useV1TeamDues(teamId);
  const teamHref = `/teams/${teamId}?tab=fee`;

  if (dues.isPending) return <PageSkeleton variant="form" />;
  if (dues.isError) {
    return (
      <div className="tm-team-dues-start">
        <ErrorState
          title="회비 정보를 불러오지 못했어요"
          message={extractErrorMessage(dues.error, '잠시 후 다시 시도해 주세요.')}
          onRetry={() => void dues.refetch()}
          retryPending={dues.isFetching}
        />
      </div>
    );
  }
  if (dues.data.started) {
    return (
      <div className="tm-team-dues-start">
        <EmptyState title="이미 회비 관리를 시작했어요" sub="회비 탭에서 회비 정보를 볼 수 있어요." cta="회비 탭으로" ctaHref={teamHref} />
      </div>
    );
  }
  if (!dues.data.viewer.canStart) {
    return (
      <div className="tm-team-dues-start">
        <EmptyState title="팀장만 회비 관리를 시작할 수 있어요" sub="팀장에게 시작해 달라고 말해 주세요." cta="회비 탭으로" ctaHref={teamHref} />
      </div>
    );
  }
  return <TeamDuesStartForm teamId={teamId} overview={dues.data} />;
}

function TeamDuesStartForm({ teamId, overview }: { teamId: string; overview: V1TeamDuesOverview }) {
  const router = useRouter();
  const start = useV1StartTeamDues(teamId);
  const members = useV1TeamMembers(teamId, { limit: 100 });
  const idPrefix = useId();
  const [draft, setDraft] = useState<Draft>(() => ({
    monthlyAmount: overview.membershipFee && overview.membershipFee > 0 ? String(overview.membershipFee) : '',
    dueDay: 10,
    bankName: '',
    accountNumber: '',
    accountHolder: '',
    openingBalance: '',
    treasurerUserId: '',
  }));
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  // 총무 후보 = 팀장을 뺀 소속 회원. 팀장은 총무가 없어도 늘 관리할 수 있다.
  const candidates = (members.data?.items ?? []).filter((member) => member.role !== 'owner');
  const treasurer = candidates.find((member) => member.userId === draft.treasurerUserId) ?? null;
  const today = toKstDateString(new Date());
  const [, month, day] = today.split('-').map(Number);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    if (key in errors) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError(null);
    const result = buildStartDuesPayload(draft);
    if ('errors' in result) {
      setErrors(result.errors);
      return;
    }
    start.mutate(result.payload, {
      onSuccess: () => router.replace(`/teams/${teamId}?tab=fee`),
      onError: (err) => setSubmitError(extractErrorMessageUnlessGated(err, '회비 관리를 시작하지 못했어요. 잠시 후 다시 시도해 주세요.')),
    });
  }

  const amountId = `${idPrefix}-amount`;
  const dueDayId = `${idPrefix}-due-day`;
  const openingId = `${idPrefix}-opening`;
  const treasurerId = `${idPrefix}-treasurer`;
  const banksId = `${idPrefix}-banks`;

  return (
    <form className="tm-team-dues-start" onSubmit={handleSubmit} noValidate>
      <fieldset className="tm-team-dues-fieldset">
        <legend className="tm-text-label">1. 월 회비</legend>
        <div className="tm-create-field">
          <label className="sr-only" htmlFor={amountId}>월 회비(원)</label>
          <div className="tm-team-dues-money">
            <input
              id={amountId}
              className={`tm-input tab-num${errors.monthlyAmount ? ' tm-auth-input-error' : ''}`}
              inputMode="numeric"
              placeholder="20,000"
              value={withCommas(draft.monthlyAmount)}
              aria-invalid={errors.monthlyAmount ? true : undefined}
              aria-describedby={errors.monthlyAmount ? `${amountId}-error` : undefined}
              onChange={(event) => update('monthlyAmount', digitsOnly(event.target.value, 8))}
            />
            <span aria-hidden="true">원</span>
          </div>
          {errors.monthlyAmount ? <p id={`${amountId}-error`} className="tm-text-caption tm-auth-field-helper tm-auth-field-helper-error" role="alert">{errors.monthlyAmount}</p> : null}
        </div>
        <div className="tm-create-field">
          <label className="sr-only" htmlFor={dueDayId}>납부일</label>
          <select
            id={dueDayId}
            className="tm-input tm-input-select"
            value={draft.dueDay}
            onChange={(event) => update('dueDay', Number(event.target.value))}
          >
            {DUE_DAY_OPTIONS.map((option) => (
              <option key={option} value={option}>{option === 31 ? '매달 말일까지' : `매달 ${option}일까지`}</option>
            ))}
          </select>
        </div>
        <p className="tm-text-caption">{month}월분부터 걷어요</p>
      </fieldset>

      <fieldset className="tm-team-dues-fieldset">
        <legend className="tm-text-label">
          2. 팀 계좌 <span className="tm-text-caption">회원에게만 보여요</span>
        </legend>
        <TextField
          label="은행"
          fieldId={`${idPrefix}-bank`}
          list={banksId}
          placeholder="예: 카카오뱅크"
          maxLength={30}
          value={draft.bankName}
          error={errors.bankName}
          onChange={(event) => update('bankName', event.target.value)}
        />
        <datalist id={banksId}>
          {BANK_SUGGESTIONS.map((bank) => <option key={bank} value={bank} />)}
        </datalist>
        <TextField
          label="계좌번호"
          fieldId={`${idPrefix}-account`}
          inputMode="numeric"
          placeholder="3333-01-2345678"
          maxLength={30}
          value={draft.accountNumber}
          error={errors.accountNumber}
          onChange={(event) => update('accountNumber', event.target.value.replace(/[^0-9-]/g, ''))}
        />
        <TextField
          label="예금주"
          fieldId={`${idPrefix}-holder`}
          placeholder="통장 주인 이름"
          maxLength={30}
          value={draft.accountHolder}
          error={errors.accountHolder}
          onChange={(event) => update('accountHolder', event.target.value)}
        />
      </fieldset>

      <fieldset className="tm-team-dues-fieldset">
        <legend className="tm-text-label">3. 지금 통장 잔액</legend>
        <div className="tm-create-field">
          <label className="sr-only" htmlFor={openingId}>지금 통장 잔액(원)</label>
          <div className="tm-team-dues-money">
            <input
              id={openingId}
              className={`tm-input tab-num${errors.openingBalance ? ' tm-auth-input-error' : ''}`}
              inputMode="numeric"
              placeholder="0"
              value={withCommas(draft.openingBalance)}
              aria-invalid={errors.openingBalance ? true : undefined}
              aria-describedby={errors.openingBalance ? `${openingId}-error` : `${openingId}-hint`}
              onChange={(event) => update('openingBalance', digitsOnly(event.target.value, 10))}
            />
            <span aria-hidden="true">원</span>
          </div>
          {errors.openingBalance ? (
            <p id={`${openingId}-error`} className="tm-text-caption tm-auth-field-helper tm-auth-field-helper-error" role="alert">{errors.openingBalance}</p>
          ) : (
            <p id={`${openingId}-hint`} className="tm-text-caption">오늘({month}월 {day}일) 기준이에요. 팀 장부가 이 금액에서 시작해요.</p>
          )}
        </div>
      </fieldset>

      <fieldset className="tm-team-dues-fieldset">
        <legend className="tm-text-label">
          4. 총무 <span className="tm-text-caption">선택</span>
        </legend>
        <div className="tm-create-field">
          <label className="sr-only" htmlFor={treasurerId}>총무</label>
          <select
            id={treasurerId}
            className="tm-input tm-input-select"
            value={draft.treasurerUserId}
            disabled={members.isPending}
            aria-describedby={`${treasurerId}-notice`}
            onChange={(event) => update('treasurerUserId', event.target.value)}
          >
            <option value="">없어요, 제가 할게요</option>
            {candidates.map((member) => (
              <option key={member.userId} value={member.userId}>{member.displayName}</option>
            ))}
          </select>
          {members.isError ? <p className="tm-text-caption tm-auth-field-helper tm-auth-field-helper-error">회원 목록을 불러오지 못해 지금은 총무 없이 시작할 수 있어요.</p> : null}
        </div>
        <div id={`${treasurerId}-notice`} className="tm-team-dues-permission" role="status">
          <span aria-hidden="true">ℹ️</span>
          <span>
            {treasurer ? (
              <>
                <b>{treasurer.displayName}</b>님과 팀장만 입금 확인·장부 쓰기를 할 수 있어요. 매니저와 다른 회원은 보기만 해요.
              </>
            ) : (
              '팀장만 입금 확인·장부 쓰기를 할 수 있어요. 매니저와 다른 회원은 보기만 해요.'
            )}
          </span>
        </div>
      </fieldset>

      {submitError ? <p className="tm-text-caption tm-auth-field-helper tm-auth-field-helper-error" role="alert">{submitError}</p> : null}
      <button className="tm-btn tm-btn-primary tm-btn-lg tm-btn-block" type="submit" disabled={start.isPending} aria-busy={start.isPending || undefined}>
        {start.isPending ? '시작하는 중이에요' : '시작하기'}
      </button>
    </form>
  );
}
