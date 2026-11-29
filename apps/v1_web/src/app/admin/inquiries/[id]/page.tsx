'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Ban, Clock, Flag, Mail, MessageSquareText, Pencil, Send, ShieldOff, Tag, UserRound } from 'lucide-react';
import {
  AdminEmpty,
  AdminPageHeader,
  AdminStatusPill,
  AdminTableSkeleton,
  AdminToasts,
  useAdminToast,
} from '@/components/admin';
import type { AdminToastVariant } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useV1AdminInquiry,
  useV1BlockReportedTeam,
  useV1ChangeAdminInquiryStatus,
  useV1ChangeTeamStatus,
  useV1ReplyAdminInquiry,
  useV1UpdateAdminInquiryReply,
} from '@/hooks/use-v1-api';
import { formatAdminDateTime } from '@/lib/date-utils';
import { extractErrorMessage } from '@/lib/error-message';
import { INQUIRY_REPORT_REASON_OPTIONS, inquiryReportReasonLabel } from '@/lib/v1-status-labels';
import type { V1AdminReportedTeamSummary, V1InquiryCategory, V1InquiryStatus } from '@/types/api';

const STATUS_LABEL: Record<V1InquiryStatus, string> = {
  received: '접수',
  reviewing: '검토중',
  answered: '답변완료',
  closed: '종결',
};

const CATEGORY_LABEL: Record<V1InquiryCategory, string> = {
  account: '계정',
  match: '매치',
  team: '팀',
  tournament: '대회',
  payment_refund: '결제/환불',
  report: '신고',
  other: '기타',
  tournament_hosting: '대회 개설',
  partnership: '제휴',
};

const STATUS_OPTIONS: Array<{ value: V1InquiryStatus; label: string }> = [
  { value: 'received', label: '접수' },
  { value: 'reviewing', label: '검토중' },
  { value: 'answered', label: '답변완료' },
  { value: 'closed', label: '종결' },
];

/**
 * Prisma @updatedAt은 생성 시점에도 createdAt과 수 밀리초 차이가 날 수 있어(같은 요청
 * 안에서도 각 필드가 별도로 타임스탬프를 찍음), 엄격한 부등호 비교는 갓 작성된(수정 안 한)
 * 답변에도 "(수정됨)"을 잘못 표시할 수 있다(Copilot 리뷰 지적, PR #61). 1초 이상 차이날
 * 때만 실제 수정으로 간주한다.
 */
function wasReplyEdited(reply: { createdAt: string; updatedAt: string }) {
  const created = new Date(reply.createdAt).getTime();
  const updated = new Date(reply.updatedAt).getTime();
  if (Number.isNaN(created) || Number.isNaN(updated)) return false;
  return updated - created > 1000;
}

function requesterName(inquiry: {
  requesterName: string | null;
  requesterEmail: string | null;
  userId: string | null;
  isGuest: boolean;
}) {
  if (inquiry.isGuest) return '비회원';
  return inquiry.requesterName ?? inquiry.requesterEmail ?? inquiry.userId?.slice(0, 8) ?? '알 수 없음';
}

function requesterContact(inquiry: {
  requesterEmail: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  isGuest: boolean;
}) {
  const email = inquiry.isGuest ? inquiry.guestEmail : inquiry.requesterEmail;
  const phone = inquiry.isGuest ? inquiry.guestPhone : null;
  if (email && phone) return `${email} · ${phone}`;
  return email ?? phone ?? '-';
}

/**
 * "이 팀은 최근 30일 동안 3건 신고됐어요 (스팸·광고 2 · 괴롭힘·욕설 1)" 형태의 롤업 문구.
 * `reasonBreakdown` 은 건수가 0인 사유는 키 자체가 없다(부재 ≠ 0) — `Object.entries` 대신
 * 사유 옵션 목록을 순회하며 존재하는 키만 뽑아 항상 같은 순서로 보여준다.
 */
function reportedTeamSummaryText(reportedTeam: V1AdminReportedTeamSummary): string {
  const breakdownParts = INQUIRY_REPORT_REASON_OPTIONS.flatMap((option) => {
    const count = reportedTeam.reasonBreakdown[option.value];
    return count ? [`${option.label} ${count}`] : [];
  });

  const base = `이 팀은 최근 ${reportedTeam.windowDays}일 동안 ${reportedTeam.recentReportCount}건 신고됐어요`;
  return breakdownParts.length > 0 ? `${base} (${breakdownParts.join(' · ')})` : base;
}

const CONFIRM_ACTION_BUTTON_CLASS =
  'h-[44px] flex-1 rounded-xl bg-red-500 text-sm font-semibold text-white transition-colors hover:bg-red-600 disabled:cursor-not-allowed disabled:bg-gray-300 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2';
const CONFIRM_CANCEL_BUTTON_CLASS =
  'h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] text-sm font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2';

/**
 * 신고 대상 팀 롤업 + 조치. `reportedTeam` 은 `inquiry.category === 'report'` 인 문의에만
 * 채워진다(그 외 문의·팀 조회 실패 시 null) — 대상을 모르면 조치 버튼 대신 안내만 보여준다.
 *
 * 팀 정지·대리 차단 둘 다 되돌릴 수 있는 조치라 모달 대신 컨택 상세 차단 확인과 같은
 * 2단계 인라인 확인(`role="group"`)을 쓴다 — 되돌릴 수 있는 동작에 모달 기계장치를
 * 복제하지 않는다(같은 저장소 관용구, `community/team-contact-status-card.tsx`).
 */
function ReportedTeamSection({
  inquiryId,
  reportedTeam,
  canWrite,
  showToast,
  onActionSuccess,
}: {
  inquiryId: string;
  reportedTeam: V1AdminReportedTeamSummary | null;
  canWrite: boolean;
  showToast: (message: string, variant?: AdminToastVariant) => void;
  onActionSuccess: () => void;
}) {
  const blockMutation = useV1BlockReportedTeam();
  const suspendMutation = useV1ChangeTeamStatus();

  const [suspendConfirming, setSuspendConfirming] = useState(false);
  const [suspendDone, setSuspendDone] = useState(false);
  const [suspendError, setSuspendError] = useState<string | null>(null);

  const [blockConfirming, setBlockConfirming] = useState(false);
  const [blockResult, setBlockResult] = useState<'blocked' | 'already' | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);

  function handleSuspend() {
    if (!reportedTeam) return;
    setSuspendError(null);
    suspendMutation.mutate(
      { id: reportedTeam.teamId, status: 'suspended', reason: `운영자 조치 (신고 ${inquiryId})` },
      {
        onSuccess: () => {
          setSuspendConfirming(false);
          setSuspendDone(true);
          showToast('팀을 정지했어요.', 'success');
          onActionSuccess();
        },
        onError: (err) => {
          const message = extractErrorMessage(err, '조치하지 못했어요. 잠시 후 다시 시도해 주세요.');
          setSuspendError(message);
          showToast(message, 'error');
        },
      },
    );
  }

  function handleBlock() {
    setBlockError(null);
    blockMutation.mutate(inquiryId, {
      onSuccess: (data) => {
        setBlockConfirming(false);
        setBlockResult(data.alreadyBlocked ? 'already' : 'blocked');
        showToast(data.alreadyBlocked ? '이미 차단된 팀이에요.' : '신고한 팀을 대신 차단했어요.', 'success');
        onActionSuccess();
      },
      onError: (err) => {
        const message = extractErrorMessage(err, '조치하지 못했어요. 잠시 후 다시 시도해 주세요.');
        setBlockError(message);
        showToast(message, 'error');
      },
    });
  }

  const isSuspended = reportedTeam?.status === 'suspended' || suspendDone;

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4" aria-label="신고 대상 팀">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">신고 대상 팀</h2>
        {reportedTeam ? <AdminStatusPill status={reportedTeam.status} /> : null}
      </div>

      {!reportedTeam ? (
        <p className="tm-on-tint mt-3 rounded-xl bg-[var(--surface-soft)] px-3 py-2 text-sm text-[var(--text-muted)]">
          신고 대상 팀을 알 수 없어요
        </p>
      ) : (
        <>
          <p className="mt-3 text-sm font-semibold text-[var(--text-strong)]">{reportedTeam.name}</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--text-body)]">{reportedTeamSummaryText(reportedTeam)}</p>

          {canWrite ? (
            <div className="mt-4 flex flex-col gap-3">
              {/* 팀 정지 — 채팅·일정·컨택을 전부 막는 강한 조치라 확인 단계 필수 */}
              {isSuspended ? (
                <p role="status" className="text-xs font-medium text-[var(--text-muted)]">
                  이 팀은 정지된 상태예요.
                </p>
              ) : suspendConfirming ? (
                <div role="group" aria-label="정지 확인" className="tm-on-tint flex flex-col gap-2 rounded-xl bg-[var(--surface-soft)] p-3">
                  <p className="text-xs text-[var(--text-muted)]">
                    정지하면 이 팀은 채팅·일정·컨택을 모두 할 수 없어요.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSuspendConfirming(false)}
                      disabled={suspendMutation.isPending}
                      className={CONFIRM_CANCEL_BUTTON_CLASS}
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={handleSuspend}
                      disabled={suspendMutation.isPending}
                      className={CONFIRM_ACTION_BUTTON_CLASS}
                    >
                      {suspendMutation.isPending ? '정지하는 중...' : '정지'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setSuspendConfirming(true)}
                  className="inline-flex h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 text-sm font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                >
                  <ShieldOff size={16} aria-hidden="true" />
                  팀 정지
                </button>
              )}
              {suspendError ? (
                <p role="alert" className="text-xs font-medium text-[var(--red700)]">
                  {suspendError}
                </p>
              ) : null}

              {/* 신고한 팀 대신 차단 — 멱등이라 이미 차단돼 있으면 alreadyBlocked: true 로 200 이 온다(에러 아님) */}
              {blockResult ? (
                <p role="status" className="text-xs font-medium text-[var(--text-muted)]">
                  {blockResult === 'already' ? '이미 차단된 팀이에요.' : '신고한 팀을 대신 차단했어요.'}
                </p>
              ) : blockConfirming ? (
                <div role="group" aria-label="차단 확인" className="tm-on-tint flex flex-col gap-2 rounded-xl bg-[var(--surface-soft)] p-3">
                  <p className="text-xs text-[var(--text-muted)]">
                    신고한 팀 명의로 이 팀을 차단해요. 신고한 팀은 더 이상 이 팀에게 컨택을 받지 않아요.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setBlockConfirming(false)}
                      disabled={blockMutation.isPending}
                      className={CONFIRM_CANCEL_BUTTON_CLASS}
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={handleBlock}
                      disabled={blockMutation.isPending}
                      className={CONFIRM_ACTION_BUTTON_CLASS}
                    >
                      {blockMutation.isPending ? '차단하는 중...' : '차단'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setBlockConfirming(true)}
                  className="inline-flex h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 text-sm font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                >
                  <Ban size={16} aria-hidden="true" />
                  신고한 팀 대신 차단
                </button>
              )}
              {blockError ? (
                <p role="alert" className="text-xs font-medium text-[var(--red700)]">
                  {blockError}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

export default function AdminInquiryDetailPage() {
  const params = useParams<{ id: string }>();
  const inquiryId = params.id;
  const { data: inquiry, isPending, isError, error, refetch } = useV1AdminInquiry(inquiryId);
  const replyMutation = useV1ReplyAdminInquiry(inquiryId);
  const updateReplyMutation = useV1UpdateAdminInquiryReply(inquiryId);
  const statusMutation = useV1ChangeAdminInquiryStatus(inquiryId);
  const { toasts, showToast } = useAdminToast();
  const [replyBody, setReplyBody] = useState('');
  const [status, setStatus] = useState<V1InquiryStatus>('reviewing');
  const [editingReplyId, setEditingReplyId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const canWrite = useAdminCanWrite();

  function startEditReply(replyId: string, currentBody: string) {
    setEditingReplyId(replyId);
    setEditDraft(currentBody);
  }

  function cancelEditReply() {
    setEditingReplyId(null);
    setEditDraft('');
  }

  function saveEditReply(replyId: string) {
    const body = editDraft.trim();
    if (!body) {
      showToast('답변 내용을 입력해 주세요.', 'error');
      return;
    }

    updateReplyMutation.mutate(
      { replyId, body },
      {
        onSuccess: () => {
          cancelEditReply();
          showToast('답변을 수정했어요.', 'success');
        },
        onError: (err) => {
          showToast(extractErrorMessage(err, '답변 수정에 실패했어요.'), 'error');
        },
      },
    );
  }

  useEffect(() => {
    if (inquiry) setStatus(inquiry.status);
  }, [inquiry]);

  function handleReplySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = replyBody.trim();
    if (!body) {
      showToast('답변 내용을 입력해 주세요.', 'error');
      return;
    }

    replyMutation.mutate(
      { body },
      {
        onSuccess: () => {
          setReplyBody('');
          showToast('답변을 등록했어요.', 'success');
        },
        onError: (err) => {
          showToast(extractErrorMessage(err, '답변 등록에 실패했어요.'), 'error');
        },
      },
    );
  }

  function handleStatusSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    statusMutation.mutate(
      { status },
      {
        onSuccess: () => {
          showToast('문의 상태를 변경했어요.', 'success');
        },
        onError: (err) => {
          showToast(extractErrorMessage(err, '상태 변경에 실패했어요.'), 'error');
        },
      },
    );
  }

  if (isPending) {
    return <AdminTableSkeleton rows={6} />;
  }

  if (isError || !inquiry) {
    return (
      <>
        <AdminPageHeader
          eyebrow="콘텐츠 · 문의"
          title="문의 상세"
          action={
            <Link
              href="/admin/inquiries"
              className="inline-flex h-[44px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 text-sm font-semibold text-[var(--text-body)] hover:bg-[var(--surface-soft)]"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              목록
            </Link>
          }
        />
        <AdminEmpty
          title="문의 정보를 불러오지 못했어요"
          description={extractErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
          action={
            <button
              type="button"
              onClick={() => void refetch()}
              className="inline-flex h-[44px] items-center justify-center rounded-xl bg-blue-500 px-4 text-sm font-semibold text-white hover:bg-blue-600"
            >
              다시 시도
            </button>
          }
        />
      </>
    );
  }

  // 파기한 문의에 새로 쓴 답변은 다시 파기할 경로가 없다 — 서버도 409 INQUIRY_PURGED 로 막는다.
  const purged = Boolean(inquiry.purgedAt);
  const canEditInquiry = canWrite && !purged;

  return (
    <>
      <AdminPageHeader
        eyebrow="콘텐츠 · 문의"
        title="문의 상세"
        description={requesterName(inquiry)}
        action={
          <Link
            href="/admin/inquiries"
            className="inline-flex h-[44px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 text-sm font-semibold text-[var(--text-body)] hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            목록
          </Link>
        }
      />

      <div className="tm-content-enter grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section className="flex min-w-0 flex-col gap-4" aria-label="문의 내용">
          <article className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">{inquiry.title}</h2>
                <div className="mt-3 flex flex-wrap gap-2 text-[length:var(--font-size-label)] text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-2">
                    <Tag size={14} aria-hidden="true" />
                    {CATEGORY_LABEL[inquiry.category]}
                  </span>
                  {inquiry.reportReason ? (
                    <span className="inline-flex items-center gap-2">
                      <Flag size={14} aria-hidden="true" />
                      {inquiryReportReasonLabel(inquiry.reportReason)}
                    </span>
                  ) : null}
                  <span className="inline-flex items-center gap-2">
                    <UserRound size={14} aria-hidden="true" />
                    {requesterName(inquiry)}
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <Mail size={14} aria-hidden="true" />
                    {requesterContact(inquiry)}
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <Clock size={14} aria-hidden="true" />
                    {formatAdminDateTime(inquiry.createdAt)}
                  </span>
                </div>
              </div>
              <AdminStatusPill status={inquiry.status} label={STATUS_LABEL[inquiry.status]} />
            </div>

            {inquiry.purgedAt ? (
              <p className="tm-on-tint mt-4 rounded-xl border border-[var(--tint-orange-border)] bg-[var(--tint-orange)] px-4 py-3 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--orange700)]">
                보관 기간이 지나 {formatAdminDateTime(inquiry.purgedAt)}에 개인정보를 파기한 문의예요. 연락처·제목·본문·답변은 되살릴 수 없어요.
              </p>
            ) : null}

            <div className="mt-5 whitespace-pre-wrap break-words rounded-xl bg-[var(--surface-soft)] px-4 py-3 text-sm leading-relaxed text-[var(--text-body)]">
              {inquiry.body}
            </div>
          </article>

          <section className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-5" aria-label="답변 내역">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">답변</h2>
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-muted)]">
                <MessageSquareText size={15} aria-hidden="true" />
                {inquiry.replies.length}
              </span>
            </div>

            {inquiry.replies.length > 0 ? (
              <ol className="flex flex-col gap-3">
                {inquiry.replies.map((reply) => {
                  const isEditing = editingReplyId === reply.replyId;
                  return (
                    <li key={reply.replyId} className="tm-on-tint rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-[var(--text-strong)]">
                          {reply.adminName ?? '운영팀'}
                          {reply.adminRole ? (
                            <span className="ml-2 text-xs font-medium text-[var(--text-muted)]">{reply.adminRole}</span>
                          ) : null}
                        </p>
                        <div className="flex items-center gap-2">
                          <time className="text-xs text-[var(--text-muted)]">
                            {formatAdminDateTime(reply.createdAt)}
                            {wasReplyEdited(reply) ? ' (수정됨)' : ''}
                          </time>
                          {canEditInquiry && !isEditing ? (
                            <button
                              type="button"
                              onClick={() => startEditReply(reply.replyId, reply.body)}
                              aria-label="답변 수정"
                              className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--border)] hover:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                            >
                              <Pencil size={15} aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {isEditing ? (
                        <div className="mt-2 flex flex-col gap-2">
                          <textarea
                            value={editDraft}
                            onChange={(event) => setEditDraft(event.target.value)}
                            rows={5}
                            maxLength={2000}
                            disabled={updateReplyMutation.isPending}
                            aria-label="답변 내용 수정"
                            className="resize-y rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 py-3 text-[length:var(--font-size-input)] leading-relaxed text-[var(--text-strong)] focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:bg-gray-50 disabled:text-gray-400"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => saveEditReply(reply.replyId)}
                              disabled={updateReplyMutation.isPending}
                              className="inline-flex h-[44px] items-center justify-center rounded-xl bg-blue-500 px-4 text-sm font-semibold text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-gray-300 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                            >
                              {updateReplyMutation.isPending ? '저장 중...' : '저장'}
                            </button>
                            <button
                              type="button"
                              onClick={cancelEditReply}
                              disabled={updateReplyMutation.isPending}
                              className="inline-flex h-[44px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 text-sm font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                            >
                              취소
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--text-body)]">{reply.body}</p>
                      )}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="tm-on-tint rounded-xl bg-[var(--surface-soft)] px-4 py-6 text-center text-sm text-[var(--text-muted)]">
                등록된 답변이 없어요.
              </div>
            )}
          </section>
        </section>

        <aside className="flex flex-col gap-4" aria-label="문의 처리">
          {inquiry.category === 'report' ? (
            <ReportedTeamSection
              inquiryId={inquiryId}
              reportedTeam={inquiry.reportedTeam}
              canWrite={canWrite}
              showToast={showToast}
              onActionSuccess={() => void refetch()}
            />
          ) : null}

          <section className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">답변 작성</h2>
            <form className="mt-3 flex flex-col gap-3" onSubmit={handleReplySubmit}>
              <label className="flex flex-col gap-1.5">
                <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">답변 내용</span>
                <textarea
                  value={replyBody}
                  onChange={(event) => setReplyBody(event.target.value)}
                  rows={8}
                  maxLength={2000}
                  disabled={!canEditInquiry || replyMutation.isPending}
                  className="resize-y rounded-xl border border-[var(--border)] px-3 py-3 text-[length:var(--font-size-input)] leading-relaxed text-[var(--text-strong)] focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:bg-gray-50 disabled:text-gray-400"
                  placeholder="답변 내용"
                />
              </label>
              {!canEditInquiry ? (
                <p className="tm-on-tint rounded-xl bg-[var(--surface-soft)] px-3 py-2 text-xs text-[var(--text-muted)]">
                  {purged ? '개인정보를 파기한 문의라 답변이나 상태를 바꿀 수 없어요.' : '지원 권한은 조회만 가능해요.'}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={!canEditInquiry || replyMutation.isPending}
                className="inline-flex h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-500 px-4 text-sm font-semibold text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-gray-300 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                <Send size={16} aria-hidden="true" />
                {replyMutation.isPending ? '등록 중...' : '답변 등록'}
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">상태 변경</h2>
            <form className="mt-3 flex flex-col gap-3" onSubmit={handleStatusSubmit}>
              <label className="flex flex-col gap-1.5">
                <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">문의 처리 상태</span>
                <select
                  value={status}
                  onChange={(event) => setStatus(event.target.value as V1InquiryStatus)}
                  disabled={!canEditInquiry || statusMutation.isPending}
                  className="h-[44px] rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:bg-gray-50 disabled:text-gray-400"
                >
                  {STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                disabled={!canEditInquiry || statusMutation.isPending}
                // 부모 <section> 이 이미 --card-surface 라 select/button 도 같은 토큰이면
                // 카드 안에 묻혀 경계가 안 보인다 — 전수검수에서 발견, --surface-soft 로 구분.
                className="inline-flex h-[44px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-4 text-sm font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                {statusMutation.isPending ? '변경 중...' : '상태 변경'}
              </button>
            </form>
          </section>
        </aside>
      </div>

      <AdminToasts toasts={toasts} />
    </>
  );
}
