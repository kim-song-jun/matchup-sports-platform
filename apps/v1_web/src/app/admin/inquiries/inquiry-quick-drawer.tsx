'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ArrowUpRight, Send } from 'lucide-react';
import {
  AdminButton,
  AdminEmpty,
  AdminInquiryStatusPill,
  AdminLinkButton,
  AdminSelect,
  AdminSlideDrawer,
} from '@/components/admin';
import type { AdminToastVariant } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useV1AdminInquiry,
  useV1ChangeAdminInquiryStatus,
  useV1ReplyAdminInquiry,
} from '@/hooks/admin/use-v1-admin-moderation';
import { formatAdminDateTime } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { inquiryReportReasonLabel } from '@/lib/v1-status-labels';
import type { V1InquiryCategory, V1InquiryStatus } from '@/types/api';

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

const POST_REPLY_STATUS_OPTIONS: Array<{ value: 'answered' | 'closed'; label: string }> = [
  { value: 'answered', label: '답변완료 (기본)' },
  { value: 'closed', label: '답변 후 바로 종결' },
];

interface InquiryQuickDrawerProps {
  inquiryId: string;
  open: boolean;
  onClose: () => void;
  onToast: (message: string, variant?: AdminToastVariant) => void;
}

export function InquiryQuickDrawer({ inquiryId, open, onClose, onToast }: InquiryQuickDrawerProps) {
  const canWrite = useAdminCanWrite();
  const { data: inquiry, isPending, isError, error, refetch } = useV1AdminInquiry(open ? inquiryId : '');
  const replyMutation = useV1ReplyAdminInquiry(inquiryId);
  const statusMutation = useV1ChangeAdminInquiryStatus(inquiryId);

  const [replyBody, setReplyBody] = useState('');
  const [postReplyStatus, setPostReplyStatus] = useState<'answered' | 'closed'>('answered');
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setReplyBody('');
    setPostReplyStatus('answered');
    setActionError(null);
  }, [inquiryId]);

  useEffect(() => {
    if (!open) setActionError(null);
  }, [open]);

  const busy = replyMutation.isPending || statusMutation.isPending;
  const purged = Boolean(inquiry?.purgedAt);
  const canEdit = canWrite && Boolean(inquiry) && !purged;

  const requesterName = !inquiry
    ? ''
    : inquiry.isGuest
      ? '비회원'
      : inquiry.requesterName ?? inquiry.requesterEmail ?? inquiry.userId?.slice(0, 8) ?? '알 수 없음';

  const requesterContact = !inquiry
    ? '-'
    : (() => {
        const email = inquiry.isGuest ? inquiry.guestEmail : inquiry.requesterEmail;
        const phone = inquiry.isGuest ? inquiry.guestPhone : null;
        if (email && phone) return `${email} · ${phone}`;
        return email ?? phone ?? '-';
      })();

  function handleQuickStatus(nextStatus: 'reviewing' | 'closed') {
    setActionError(null);
    statusMutation.mutate(
      { status: nextStatus },
      {
        onSuccess: () => {
          onToast(
            nextStatus === 'closed'
              ? '문의 상태를 종결로 변경했어요.'
              : '문의 상태를 검토중으로 변경했어요.',
            'success',
          );
          void refetch();
        },
        onError: (err) => {
          setActionError(extractOperatorErrorMessage(err, '상태 변경에 실패했어요.'));
        },
      },
    );
  }

  function handleReplySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = replyBody.trim();
    if (!body) {
      setActionError('답변 내용을 입력해 주세요.');
      return;
    }
    setActionError(null);

    replyMutation.mutate(
      { body },
      {
        onSuccess: () => {
          setReplyBody('');
          if (postReplyStatus === 'closed') {
            statusMutation.mutate(
              { status: 'closed' },
              {
                onSuccess: () => {
                  setPostReplyStatus('answered');
                  onToast('답변을 등록하고 문의를 종결했어요.', 'success');
                  void refetch();
                },
                onError: (err) => {
                  const detail = extractOperatorErrorMessage(err, '상태 변경에서 다시 시도해 주세요.');
                  setActionError(`답변은 등록됐지만 종결 처리에 실패했어요. (${detail})`);
                  void refetch();
                },
              },
            );
            return;
          }
          onToast('답변을 등록했어요.', 'success');
          void refetch();
        },
        onError: (err) => {
          setActionError(extractOperatorErrorMessage(err, '답변 등록에 실패했어요.'));
        },
      },
    );
  }

  return (
    <AdminSlideDrawer
      open={open}
      onClose={onClose}
      pending={busy}
      title={inquiry?.title ?? '문의 빠른 처리'}
      subtitle={inquiry ? `${CATEGORY_LABEL[inquiry.category]} · ${requesterName}` : undefined}
      size="lg"
      footer={
        <div className="flex items-center justify-between gap-2">
          {canEdit && inquiry ? (
            <div className="flex items-center gap-1.5">
              {inquiry.status !== 'reviewing' ? (
                <AdminButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => handleQuickStatus('reviewing')}
                >
                  검토중으로 변경
                </AdminButton>
              ) : null}
              {inquiry.status !== 'closed' ? (
                <AdminButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => handleQuickStatus('closed')}
                >
                  바로 종결
                </AdminButton>
              ) : null}
            </div>
          ) : (
            <span />
          )}
          <AdminLinkButton
            href={`/admin/inquiries/${encodeURIComponent(inquiryId)}`}
            variant="secondary"
            size="sm"
            icon={<ArrowUpRight size={14} aria-hidden="true" />}
          >
            전체 상세 열기
          </AdminLinkButton>
        </div>
      }
    >
      {isPending ? (
        <div className="flex flex-col gap-3 py-4" role="status" aria-label="문의 정보 불러오는 중">
          <div className="h-4 w-2/3 animate-pulse rounded bg-[var(--surface-soft)]" />
          <div className="h-4 w-1/2 animate-pulse rounded bg-[var(--surface-soft)]" />
          <div className="h-24 w-full animate-pulse rounded bg-[var(--surface-soft)]" />
        </div>
      ) : isError || !inquiry ? (
        <AdminEmpty
          title="문의 정보를 불러오지 못했어요"
          description={extractOperatorErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
          action={
            <AdminButton type="button" variant="primary" size="sm" onClick={() => void refetch()}>
              다시 시도
            </AdminButton>
          }
        />
      ) : (
        <div className="flex flex-col gap-5">
          {actionError ? (
            <p
              role="alert"
              className="tm-on-tint rounded-lg border border-[var(--tint-red-border)] bg-[var(--tint-red)] px-3 py-2 text-[length:var(--font-size-caption)] font-medium text-[var(--red700)]"
            >
              {actionError}
            </p>
          ) : null}

          <dl className="divide-y divide-[var(--list-row-border)] border-y border-[var(--list-row-border)]">
            <DrawerRow
              label="상태"
              value={<AdminInquiryStatusPill status={inquiry.status} label={STATUS_LABEL[inquiry.status]} />}
            />
            <DrawerRow
              label="분류"
              value={
                inquiry.reportReason
                  ? `${CATEGORY_LABEL[inquiry.category]} · ${inquiryReportReasonLabel(inquiry.reportReason)}`
                  : CATEGORY_LABEL[inquiry.category]
              }
            />
            <DrawerRow label="문의자" value={requesterName} />
            <DrawerRow label="연락처" value={requesterContact} />
            <DrawerRow label="접수 시각" value={formatAdminDateTime(inquiry.createdAt)} />
            {inquiry.reportedTeam ? (
              <DrawerRow
                label="신고 대상 팀"
                value={`${inquiry.reportedTeam.name} (최근 ${inquiry.reportedTeam.windowDays}일 ${inquiry.reportedTeam.recentReportCount}건)`}
              />
            ) : null}
          </dl>

          {inquiry.purgedAt ? (
            <p className="tm-on-tint rounded-lg border border-[var(--tint-orange-border)] bg-[var(--tint-orange)] px-3 py-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--orange700)]">
              보관 기간이 지나 {formatAdminDateTime(inquiry.purgedAt)}에 개인정보를 파기한 문의예요.
            </p>
          ) : null}

          <section aria-label="문의 본문">
            <h3 className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-muted)]">문의 내용</h3>
            <p className="mt-2 whitespace-pre-wrap break-words text-[length:var(--font-size-body-sm)] leading-relaxed text-[var(--text-body)]">
              {inquiry.body}
            </p>
          </section>

          <section aria-label="답변 내역" className="border-t border-[var(--list-row-border)] pt-4">
            <h3 className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-muted)]">
              답변 내역 ({inquiry.replies.length}건)
            </h3>
            {inquiry.replies.length > 0 ? (
              <ol className="mt-2 divide-y divide-[var(--list-row-border)]">
                {inquiry.replies.map((reply) => (
                  <li key={reply.replyId} className="py-2.5">
                    <div className="flex items-center justify-between gap-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                      <span className="font-semibold text-[var(--text-strong)]">{reply.adminName ?? '운영팀'}</span>
                      <time>{formatAdminDateTime(reply.createdAt)}</time>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">
                      {reply.body}
                    </p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                등록된 답변이 없어요.
              </p>
            )}
          </section>

          {canEdit ? (
            <form
              className="flex flex-col gap-3 border-t border-[var(--list-row-border)] pt-4"
              onSubmit={handleReplySubmit}
              aria-label="빠른 답변 작성"
            >
              <label className="flex flex-col gap-1.5">
                <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
                  빠른 답변
                </span>
                <textarea
                  value={replyBody}
                  onChange={(event) => setReplyBody(event.target.value)}
                  rows={4}
                  maxLength={2000}
                  disabled={busy}
                  placeholder="답변 내용을 입력해 주세요."
                  className="resize-y rounded-xl bg-[var(--surface-soft)] px-3 py-2.5 text-[length:var(--font-size-input)] leading-relaxed text-[var(--text-strong)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50"
                />
              </label>
              <AdminSelect
                fullWidth
                label="답변 등록 후 상태"
                value={postReplyStatus}
                onChange={(val) => setPostReplyStatus(val as 'answered' | 'closed')}
                disabled={busy}
                options={POST_REPLY_STATUS_OPTIONS}
              />
              <AdminButton
                type="submit"
                variant="primary"
                disabled={busy}
                icon={<Send size={14} aria-hidden="true" />}
                className="w-full"
              >
                {busy
                  ? '처리 중...'
                  : postReplyStatus === 'closed'
                    ? '답변 등록 및 종결'
                    : '답변 등록'}
              </AdminButton>
            </form>
          ) : (
            <p className="border-t border-[var(--list-row-border)] pt-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              {purged ? '개인정보를 파기한 문의라 답변이나 상태를 바꿀 수 없어요.' : '지원 권한은 조회만 가능해요.'}
            </p>
          )}
        </div>
      )}
    </AdminSlideDrawer>
  );
}

function DrawerRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-[length:var(--font-size-body-sm)]">
      <dt className="w-[88px] shrink-0 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
        {label}
      </dt>
      <dd className="min-w-0 flex-1 break-words text-right text-[var(--text-strong)]">{value}</dd>
    </div>
  );
}
