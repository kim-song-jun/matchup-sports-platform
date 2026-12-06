'use client';

import { useEffect, useState } from 'react';
import { Send, User as UserIcon, Users, Trophy, AlertTriangle, X } from 'lucide-react';
import { useModalA11y } from '../v1-ui/use-modal-a11y';
import { useV1AdminLeagueMatchList, useV1AdminPushAudience, useV1AdminSendPush, useV1AdminTournaments, useV1AdminUsers } from '@/hooks/use-v1-api';
import { extractErrorMessage } from '@/lib/error-message';
import { EntityPicker, type EntityPickerItem } from './entity-picker';
import { useAdminToast, AdminToasts } from './admin-toast';
import { AdminButton } from './admin-button';
import { adminPushGenderLabel } from '@/lib/admin-labels';
import type { V1AdminPushAudience, V1AdminPushGender, V1AdminPushSendPayload, V1AdminPushSendResult, V1AdminPushSendTarget } from '@/types/api';
import { PushNotificationPreview } from './push-notification-preview';

// ── Constants ────────────────────────────────────────────────────────────
const TITLE_MAX = 60;
const BODY_MAX = 200;

function formatUserLabel(user: { nickname: string | null; displayName: string | null; email: string | null }) {
  return user.nickname ?? user.displayName ?? user.email ?? '이름 없음';
}

function segmentButtonClass(active: boolean) {
  return [
    'inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 rounded-xl text-[length:var(--font-size-body-sm)] font-semibold whitespace-nowrap transition-colors',
    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
    active
      ? 'bg-blue-500 text-white'
      : 'tm-on-tint bg-[var(--surface-soft)] text-[var(--text-muted)] hover:bg-[var(--grey300)]',
  ].join(' ');
}

// ── Bulk send confirm dialog (mirrors AdminReasonModal/GrantModal inline dialog pattern) ──
interface BulkConfirmModalProps {
  open: boolean;
  pending: boolean;
  title: string;
  /** 확인창 제목·확정 버튼에 쓰는 이름 — 전체 회원은 '전체 발송', 대회·리그는 '참가팀 발송' */
  actionLabel: string;
  /** 누구에게 가는지 — 대상(전체 회원 / 대회·리그 이름)과 성별 조건을 사람이 읽는 문장으로 */
  audienceLabel: string;
  genderLabel: string;
  /** 예상 인원. 조회 중이면 undefined, 실패면 null */
  audience: V1AdminPushAudience | null | undefined;
  onConfirm: () => void;
  onClose: () => void;
}

function BulkConfirmModal({ open, pending, title, actionLabel, audienceLabel, genderLabel, audience, onConfirm, onClose }: BulkConfirmModalProps) {
  const {
    dialogRef: panelRef,
    initialFocusRef: confirmButtonRef,
    onBackdropClick,
    mounted,
    closing,
  } = useModalA11y<HTMLButtonElement>({ open, onClose, pending });

  if (!mounted) return null;

  // 인원을 모르는 상태(조회 중·실패)로 되돌릴 수 없는 발송을 누르게 두지 않는다 — 실패하면 닫고 폼의 '다시 세기'로 센 뒤 다시 연다.
  const countKnown = audience !== undefined && audience !== null;
  const countText = audience === undefined
    ? '예상 인원을 세는 중이에요…'
    : audience === null
      ? '예상 인원을 불러오지 못했어요. 창을 닫고 ‘다시 세기’를 눌러 주세요.'
      : `알림함에 저장할 예상 인원 ${audience.recipients.toLocaleString()}명` + (audience.noticeOff > 0 ? ` (공지 알림을 끈 ${audience.noticeOff.toLocaleString()}명 제외)` : '');

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/40 backdrop-blur-[2px] tm-modal-scrim${closing ? ' is-closing' : ''}`}
      onClick={onBackdropClick}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="push-broadcast-confirm-title"
        aria-describedby="push-broadcast-confirm-desc"
        className={`bg-[var(--card-surface)] rounded-2xl shadow-[var(--shadow-modal)] w-full max-w-[440px] overflow-hidden tm-modal-panel${closing ? ' is-closing' : ''}`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
          <h2 id="push-broadcast-confirm-title" className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)] flex items-center gap-2">
            <AlertTriangle size={17} className="text-[var(--orange500)]" aria-hidden="true" />
            {actionLabel} 확인
          </h2>
          <button
            type="button"
            onClick={() => !pending && onClose()}
            disabled={pending}
            aria-label="모달 닫기"
            className="flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:opacity-40"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-5 flex flex-col gap-3">
          <p id="push-broadcast-confirm-desc" className="text-[length:var(--font-size-body-sm)] text-[var(--text-body)] leading-relaxed">
            아래 대상의 알림함에 저장하고, 등록된 앱·웹 기기로 푸시를 보내요. 이 작업은 되돌릴 수 없어요.
          </p>
          <dl className="tm-on-tint bg-[var(--surface-soft)] border border-[var(--border)] rounded-xl px-4 py-3 flex flex-col gap-2">
            <div>
              <dt className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)] mb-0.5">제목</dt>
              <dd className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)] break-words">{title}</dd>
            </div>
            <div>
              <dt className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)] mb-0.5">받는 사람</dt>
              <dd className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)] break-words">{audienceLabel} · {genderLabel}</dd>
            </div>
            <div>
              <dt className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)] mb-0.5">예상 인원</dt>
              <dd data-testid="push-confirm-audience" className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)] break-words">{countText}</dd>
            </div>
          </dl>
        </div>

        <div className="flex items-center gap-2 px-5 pb-5">
          <button
            type="button"
            onClick={() => !pending && onClose()}
            disabled={pending}
            className="tm-on-tint flex-1 h-[48px] rounded-xl text-[length:var(--font-size-body)] font-semibold text-[var(--text-muted)] bg-[var(--surface-soft)] hover:bg-[var(--grey300)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:opacity-50"
          >
            취소
          </button>
          <button
            ref={confirmButtonRef}
            type="button"
            onClick={onConfirm}
            disabled={pending || !countKnown}
            className="flex-1 h-[48px] rounded-xl text-[length:var(--font-size-body)] font-semibold bg-red-500 text-white hover:bg-red-600 transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:opacity-50"
          >
            {pending ? '발송 중…' : actionLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Result stat tile ─────────────────────────────────────────────────────
function ResultStat({ label, value, tone }: { label: string; value: number; tone: 'success' | 'neutral' | 'danger' }) {
  const toneClass =
    tone === 'success'
      ? 'text-[var(--blue700)] bg-[var(--blue50)]'
      : tone === 'danger'
        ? 'text-[var(--red700)] bg-[var(--red50)]'
        : 'tm-on-tint text-[var(--text-muted)] bg-[var(--surface-soft)]';
  return (
    <div className={`flex flex-col items-center justify-center gap-0.5 rounded-xl px-3 py-4 ${toneClass}`}>
      <span className="text-[length:var(--font-size-subhead)] font-bold tabular-nums">{value}</span>
      <span className="text-[length:var(--font-size-caption)] font-medium">{label}</span>
    </div>
  );
}

/**
 * 푸시 도달 상황 요약 — 웹 구독과 앱 기기를 **각각 한 줄씩**.
 *
 * "앱 알림 생성" 숫자만 보면 푸시까지 나간 것으로 읽히지만, 구독이 0건이면 푸시는
 * 한 건도 나가지 않는다(알림함에만 남는다). 그 상태를 숫자 대신 문장으로 밝힌다.
 * 두 채널을 합치지 않는 이유: 합치면 폰이 받았다는 사실이 깨진 브라우저 구독을 가리고,
 * 반대로 브라우저가 받았다는 사실이 앱 쪽 장애를 가린다.
 */
function PushDeliveryNote({
  push,
}: {
  push: NonNullable<V1AdminPushSendResult['push']>;
}) {
  const web = {
    label: '웹 푸시',
    tone: noteTone(push.disabled, push.failed, push.subscriptions),
    message: push.disabled
      ? '서버에 VAPID 키가 설정되지 않아 웹 푸시가 꺼져 있어요. 알림함에만 남았어요.'
      : push.subscriptions === 0
        ? '브라우저 알림을 켠 사용자가 없어 푸시는 나가지 않았어요. 알림함에만 남았어요.'
        : `구독 ${push.subscriptions}건 중 ${push.delivered}건 전송${push.failed > 0 ? `, ${push.failed}건 실패` : ''}`,
  };
  // 이 필드가 없던 서버(또는 그때 저장된 브로드캐스트 재생 응답)의 결과는 앱 줄을 그리지
  // 않는다 — "앱 기기 0건" 이라고 쓰면 사실이 아닌 것을 사실처럼 말하게 된다.
  const native = push.native
    ? {
        label: '앱 푸시',
        tone: noteTone(push.native.disabled, push.native.failed, push.native.devices),
        message: push.native.disabled
          ? '서버에 APNs·FCM 키가 설정되지 않아 앱 푸시가 꺼져 있어요. 알림함에만 남았어요.'
          : push.native.devices === 0
            ? '앱에서 알림을 켠 기기가 없어 앱 푸시는 나가지 않았어요.'
            : `기기 ${push.native.devices}대 중 ${push.native.delivered}대 전송${push.native.failed > 0 ? `, ${push.native.failed}대 실패` : ''}`,
      }
    : null;

  return (
    <div className="flex flex-col gap-2">
      {[web, native].map((line) =>
        line ? (
          <p key={line.label} className={`rounded-xl border px-3 py-3 text-[length:var(--font-size-label)] leading-relaxed ${line.tone}`}>
            <span className="font-semibold">{line.label} </span>
            {line.message}
          </p>
        ) : null,
      )}
    </div>
  );
}

function noteTone(disabled: boolean, failed: number, targets: number): string {
  if (disabled || failed > 0) return 'border-[var(--tint-red-border)] bg-[var(--red50)] text-[var(--red700)]';
  if (targets === 0) return 'border-[var(--tint-orange-border)] bg-[var(--orange50)] text-[var(--orange700)]';
  return 'border-[var(--tint-blue-border)] bg-[var(--blue50)] text-[var(--blue700)]';
}


/**
 * 웹 구독과 앱 기기 어느 쪽으로도 푸시가 접수되지 않은 것이 **확실한가**.
 *
 * `native` 가 없는 응답(이 필드 이전 서버, 그때 저장된 브로드캐스트 재생 응답)은 앱 쪽을
 * 알 수 없는 것이지 안 나간 것이 아니다 — 모르는 것을 "안 나갔다" 로 말하면 실제로 폰에
 * 도착한 발송을 운영자가 장애로 오인한다. 그 경우는 결과 카드의 웹 줄만 남기고 토스트
 * 경고는 붙이지 않는다.
 */
function pushReachedNobody(push: NonNullable<V1AdminPushSendResult['push']>): boolean {
  if (!push.native) return false;
  const webNowhere = push.disabled || push.subscriptions === 0;
  const nativeNowhere = push.native.disabled || push.native.devices === 0;
  return webNowhere && nativeNowhere;
}

/** 웹이든 앱이든 어느 채널이 꺼져 있거나 전송에 실패했는가 — 결과 카드의 red 톤과 같은 기준. */
function pushReportedTrouble(push: NonNullable<V1AdminPushSendResult['push']>): boolean {
  if (push.disabled || push.failed > 0) return true;
  return !!push.native && (push.native.disabled || push.native.failed > 0);
}

// ── 대회·리그 선택 ────────────────────────────────────────────────────────
/**
 * 대회와 리그를 한 목록에 섞어 고른다. 서버는 둘을 같은 id 공간으로 다루므로(같은 신청 테이블)
 * 어느 쪽 id 든 그대로 보낼 수 있다. 대상 종류가 대회·리그일 때만 그려서, 다른 대상을 고른 화면이
 * 쓸데없이 목록을 불러오지 않게 한다.
 */
function CompetitionPicker({
  value,
  onChange,
  disabled,
}: {
  value: EntityPickerItem | null;
  onChange: (item: EntityPickerItem | null) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim() || undefined;
  const { data: tournaments, isPending: tournamentsPending } = useV1AdminTournaments({ q, limit: 10 });
  const { data: leagues, isPending: leaguesPending } = useV1AdminLeagueMatchList({ q });
  const items: EntityPickerItem[] = [
    ...(tournaments?.items ?? []).map((row) => ({ id: row.id, label: row.title, description: '대회' })),
    ...(leagues?.items ?? []).slice(0, 10).map((row) => ({ id: row.leagueId, label: row.title, description: '리그' })),
  ];
  return (
    <EntityPicker
      id="push-send-competition"
      value={value}
      onChange={onChange}
      items={items}
      onSearch={setQuery}
      loading={tournamentsPending || leaguesPending}
      placeholder="대회·리그 이름 검색"
      disabled={disabled}
      emptyText="결과가 없어요."
      showResultsWithoutQuery
    />
  );
}

// ── Component ─────────────────────────────────────────────────────────────
export function PushSendForm() {
  const [target, setTarget] = useState<V1AdminPushSendTarget>('user');
  const [query, setQuery] = useState('');
  const [pickedUser, setPickedUser] = useState<EntityPickerItem | null>(null);
  const [pickedCompetition, setPickedCompetition] = useState<EntityPickerItem | null>(null);
  // 성별을 안 고르면(undefined) 구분 없이 모두에게 간다. 고르면 그 성별 + 성별 미입력 회원.
  const [gender, setGender] = useState<V1AdminPushGender | undefined>(undefined);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [result, setResult] = useState<V1AdminPushSendResult | null>(null);

  const { toasts, showToast } = useAdminToast();
  const sendMutation = useV1AdminSendPush();
  const { data: usersPage, isPending: usersPending } = useV1AdminUsers(
    query ? { q: query, limit: 10 } : undefined,
  );

  const trimmedTitle = title.trim();
  const bulk = target !== 'user';
  const hasRecipient = target === 'user' ? !!pickedUser : target === 'competition' ? !!pickedCompetition : true;
  const canSubmit = trimmedTitle.length > 0 && !sendMutation.isPending && hasRecipient;

  // 예상 인원 — 대상이 정해진 단체 발송일 때만 센다. 실제 발송과 같은 서버 조건이다.
  const audienceQuery = useV1AdminPushAudience(
    target === 'broadcast'
      ? { target: 'broadcast', gender }
      : target === 'competition' && pickedCompetition
        ? { target: 'competition', competitionId: pickedCompetition.id, gender }
        : null,
  );
  const audienceLabel = target === 'competition'
    ? `${pickedCompetition?.label ?? ''} 참가 확정 팀의 팀원`
    : '전체 회원';
  const bulkActionLabel = target === 'competition' ? '참가팀 발송' : '전체 발송';

  function buildPayload(): V1AdminPushSendPayload {
    return {
      target,
      userId: target === 'user' ? (pickedUser?.id ?? undefined) : undefined,
      competitionId: target === 'competition' ? (pickedCompetition?.id ?? undefined) : undefined,
      gender: bulk ? gender : undefined,
      title: trimmedTitle,
      body: body.trim() || undefined,
      url: url.trim() || undefined,
    };
  }

  function executeSend() {
    sendMutation.mutate(buildPayload(), {
      onSuccess: (data) => {
        setResult(data);
        // 푸시가 한 건도 안 나간 경우를 성공 토스트로 덮지 않는다 — 상세는 아래 결과 카드에 있다.
        // 웹과 앱 어느 한쪽으로라도 나갔으면 "나가지 않았다" 가 아니다.
        const pushWentNowhere = data.push ? pushReachedNobody(data.push) : false;
        // 결과 카드가 red 로 강조하는 것(꺼짐·전송 실패)은 토스트도 같은 톤이어야 한다 —
        // 카드는 스크롤 아래에 있고, 운영자가 먼저 보는 건 토스트다.
        const pushHadTrouble = data.push ? pushReportedTrouble(data.push) : false;
        showToast(
          `발송 완료 — 앱 알림 ${data.sent}건 · 스킵 ${data.skipped}건 · 실패 ${data.failed}건` +
            (pushWentNowhere ? ' (푸시는 나가지 않았어요)' : pushHadTrouble ? ' (푸시 일부가 실패했어요)' : '') +
            (data.historyRecorded === false ? ' (발송 이력 저장 실패 — 다시 발송하지 마세요)' : ''),
          // 토스트는 success/error 두 가지뿐이라, 푸시가 아무 데도 안 갔거나 실패한 경우도
          // '성공'으로 흘려보내지 않도록 error 로 띄워 눈에 걸리게 한다.
          data.failed > 0 || pushWentNowhere || pushHadTrouble || data.historyRecorded === false ? 'error' : 'success',
        );
        setConfirmOpen(false);
        setTitle('');
        setBody('');
        setUrl('');
        setPickedUser(null);
      },
      onError: (err) => {
        showToast(extractErrorMessage(err, '푸시 발송에 실패했어요.'), 'error');
        setConfirmOpen(false);
      },
    });
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    // 단체 발송(전체 회원·대회/리그 참가팀)은 파급력이 크므로 확인 모달을 거쳐야만 실제 발송된다.
    if (bulk) {
      setConfirmOpen(true);
      return;
    }
    executeSend();
  }

  const userItems: EntityPickerItem[] = (usersPage?.items ?? []).map((user) => ({
    id: user.userId,
    label: formatUserLabel(user),
    description: user.email ?? undefined,
  }));

  return (
    <div className="flex flex-col gap-5">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start"
      >
        <div className="flex flex-col gap-5 bg-[var(--card-surface)] border border-[var(--border)] rounded-xl p-5 md:p-6">
          {/* Target toggle */}
        <div className="flex flex-col gap-2">
          <span id="push-send-target-label" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
            발송 대상
          </span>
          <div role="radiogroup" aria-labelledby="push-send-target-label" className="flex flex-wrap gap-2 xl:grid xl:grid-cols-3">
            {([
              { value: 'user', label: '특정 유저', Icon: UserIcon },
              { value: 'broadcast', label: '전체 회원', Icon: Users },
              { value: 'competition', label: '대회·리그 참가팀', Icon: Trophy },
            ] as const).map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={target === value}
                onClick={() => {
                  setTarget(value);
                  setResult(null);
                }}
                disabled={sendMutation.isPending}
                className={segmentButtonClass(target === value)}
              >
                <Icon size={15} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* User picker */}
        {target === 'user' && (
          <div className="flex flex-col gap-2">
            <label htmlFor="push-send-user" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
              받는 사람
            </label>
            <EntityPicker
              id="push-send-user"
              value={pickedUser}
              onChange={setPickedUser}
              items={userItems}
              onSearch={setQuery}
              loading={usersPending}
              placeholder="닉네임 또는 이메일 검색"
              disabled={sendMutation.isPending}
              emptyText="결과가 없어요."
            />
          </div>
        )}

        {/* Competition picker */}
        {target === 'competition' && (
          <div className="flex flex-col gap-2">
            <label htmlFor="push-send-competition" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
              대회·리그
            </label>
            <CompetitionPicker value={pickedCompetition} onChange={setPickedCompetition} disabled={sendMutation.isPending} />
          </div>
        )}

          {/* Gender filter — 단체 발송에만 */}
          {bulk && (
            <div className="flex flex-col gap-2">
              <span id="push-send-gender-label" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
                받는 성별
              </span>
              <div role="radiogroup" aria-labelledby="push-send-gender-label" className="grid grid-cols-3 gap-2">
                {([
                  { value: undefined, label: '구분 없음' },
                  { value: 'male', label: '남성' },
                  { value: 'female', label: '여성' },
                ] as const).map(({ value, label }) => (
                  <button
                    key={label}
                    type="button"
                    role="radio"
                    aria-checked={gender === value}
                    onClick={() => setGender(value)}
                    disabled={sendMutation.isPending}
                    className={segmentButtonClass(gender === value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] leading-relaxed">
                {gender
                  ? '고른 성별과 성별을 입력하지 않은 회원이 함께 받아요. 같은 팀의 반대 성별 회원은 제외돼요.'
                  : '성별 구분 없이 대상 전원이 받아요.'}
              </p>
            </div>
          )}

          {/* Title */}
          <div className="flex flex-col gap-2">
            <label htmlFor="push-send-title" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
              제목 <span className="text-[var(--red700)]" aria-hidden="true">*</span>
              <span className="sr-only">(필수)</span>
            </label>
            <input
              id="push-send-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={TITLE_MAX}
              disabled={sendMutation.isPending}
              placeholder="알림 제목을 입력해 주세요."
              aria-required="true"
              className="h-[44px] px-3 text-[length:var(--font-size-input)] bg-[var(--surface-soft)] rounded-xl text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none focus:bg-[var(--card-surface)] focus:ring-2 focus:ring-blue-500/20 transition-colors disabled:opacity-50"
            />
            <p className="text-[length:var(--font-size-micro)] text-right text-[var(--text-muted)] tabular-nums">
              {title.length} / {TITLE_MAX}
            </p>
          </div>

          {/* Body */}
          <div className="flex flex-col gap-2">
            <label htmlFor="push-send-body" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
              내용
            </label>
            <textarea
              id="push-send-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={BODY_MAX}
              rows={3}
              disabled={sendMutation.isPending}
              placeholder="알림 내용을 입력해 주세요. (선택)"
              className="px-3 py-3 text-[length:var(--font-size-input)] bg-[var(--surface-soft)] rounded-xl text-[var(--text-strong)] resize-none placeholder:text-[var(--text-muted)] focus:outline-none focus:bg-[var(--card-surface)] focus:ring-2 focus:ring-blue-500/20 transition-colors disabled:opacity-50"
            />
            <p className="text-[length:var(--font-size-micro)] text-right text-[var(--text-muted)] tabular-nums">
              {body.length} / {BODY_MAX}
            </p>
          </div>

          {/* URL */}
          <div className="flex flex-col gap-2">
            <label htmlFor="push-send-url" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
              이동 링크 <span className="text-[var(--text-muted)] font-normal">(선택)</span>
            </label>
            <input
              id="push-send-url"
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={sendMutation.isPending}
              placeholder="/notices/123"
              className="h-[44px] px-3 text-[length:var(--font-size-input)] bg-[var(--surface-soft)] rounded-xl text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none focus:bg-[var(--card-surface)] focus:ring-2 focus:ring-blue-500/20 transition-colors disabled:opacity-50"
            />
          </div>

          <AdminButton
            type="submit"
            variant="primary"
            disabled={!canSubmit}
            aria-disabled={!canSubmit}
            icon={<Send size={16} aria-hidden="true" />}
            className="w-full"
          >
            {sendMutation.isPending
              ? '발송 중…'
              : bulk
                ? `${bulkActionLabel} 확인`
                : '발송하기'}
          </AdminButton>
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-6" aria-label="미리보기 및 예상 대상">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-5">
            <PushNotificationPreview
              title={trimmedTitle || '알림 제목을 입력해 주세요.'}
              body={body.trim() || null}
              url={url.trim() || null}
              layout="stack"
              isPlaceholder={!trimmedTitle}
            />
          </div>

          {/* Bulk notice + 예상 인원 */}
          {bulk && (
            <div
              role="note"
              className="text-[length:var(--font-size-label)] text-[var(--orange700)] bg-[var(--tint-orange)] border border-[var(--tint-orange-border)] rounded-xl px-4 py-3 flex flex-col gap-2"
            >
              <p className="flex items-start gap-2">
                <AlertTriangle size={15} className="text-[var(--orange700)] shrink-0 mt-0.5" aria-hidden="true" />
                {target === 'competition'
                  ? '확정 팀의 팀원에게 보내요. 확정 전 팀과 공지 알림을 끈 회원은 빠져요.'
                  : '모든 활성 회원의 알림함에 저장해요. 공지 알림을 꺼둔 회원은 제외하고, 앱·웹 푸시는 수신 기기를 등록한 회원에게 보내요.'}
              </p>
              <p data-testid="push-audience-estimate" className="font-semibold pl-6">
                {target === 'competition' && !pickedCompetition
                  ? '대회·리그를 고르면 예상 인원을 보여 드려요.'
                  : audienceQuery.isError
                    ? '예상 인원을 불러오지 못했어요.'
                    : audienceQuery.data
                      ? `예상 인원 ${audienceQuery.data.recipients.toLocaleString()}명` +
                        (audienceQuery.data.noticeOff > 0 ? ` (공지 알림을 끈 ${audienceQuery.data.noticeOff.toLocaleString()}명 제외)` : '')
                      : '예상 인원을 세는 중이에요…'}
                {audienceQuery.isError && (
                  <button
                    type="button"
                    onClick={() => void audienceQuery.refetch()}
                    className="ml-2 min-h-[44px] px-2 underline focus-visible:outline-2 focus-visible:outline-blue-500"
                  >
                    다시 세기
                  </button>
                )}
              </p>
            </div>
          )}
        </aside>
      </form>

      {/* Result summary */}
      {result && (
        <div role="status" aria-live="polite" className="flex flex-col gap-3" data-testid="push-send-result">
          {result.historyRecorded === false && <p className="text-[length:var(--font-size-label)] text-[var(--red700)]">발송 처리는 끝났지만 이력 저장에 실패했어요. 중복 발송을 피하려면 다시 발송하지 말고 운영 로그를 확인해 주세요.</p>}
          <div className="grid grid-cols-3 gap-3">
            <ResultStat label="앱 알림 생성" value={result.sent} tone="success" />
            <ResultStat label="스킵" value={result.skipped} tone="neutral" />
            <ResultStat label="실패" value={result.failed} tone={result.failed > 0 ? 'danger' : 'neutral'} />
          </div>
          {/*
            앱 알림 생성 건수만 보면 "푸시도 갔다"고 오해하기 쉽다. 실제로는 구독이
            0건이면 푸시는 한 건도 나가지 않는다 — 그 경우를 눈에 보이게 만든다.
          */}
          {result.push && <PushDeliveryNote push={result.push} />}
        </div>
      )}

      <BulkConfirmModal
        open={confirmOpen}
        pending={sendMutation.isPending}
        title={trimmedTitle}
        actionLabel={bulkActionLabel}
        audienceLabel={audienceLabel}
        genderLabel={adminPushGenderLabel(gender)}
        audience={audienceQuery.isError ? null : audienceQuery.data}
        onConfirm={executeSend}
        onClose={() => {
          if (!sendMutation.isPending) setConfirmOpen(false);
        }}
      />

      <AdminToasts toasts={toasts} />
    </div>
  );
}
