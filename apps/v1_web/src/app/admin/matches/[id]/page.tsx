'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, UserRound, Users } from 'lucide-react';
import {
  AdminButton,
  AdminDetailSkeleton,
  AdminEmpty,
  AdminLinkButton,
  AdminPageHeader,
  AdminReasonModal,
  AdminStatusPill,
  AdminToasts,
  STATUS_META,
  useAdminToast,
} from '@/components/admin';
import { AdminMatchHiddenBanner, AdminMatchVisibilityCard } from '@/components/admin/admin-match-visibility';
import { AdminVisibilityBadge } from '@/components/admin/competition-visibility-row-action';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1AdminMatch, useV1ChangeMatchStatus } from '@/hooks/admin/use-v1-admin-moderation';
import { formatAdminDateTime } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { useAdminListReturnHref } from '../../use-admin-url-list-query';

/**
 * 매치 상세. 백엔드(`GET /admin/matches/:matchId`)·훅·타입은 이미 있었는데 이 화면이 없어서
 * 아무도 부르지 않는 상태였다 — 목록에서 행을 눌러도 갈 곳이 없었다.
 *
 * 상태 변경은 목록 화면이 계속 담당한다: 사유 입력 모달과 뮤테이션이 거기 있고, 같은 액션을
 * 두 곳에 두면 M4 에서 정리한 '이중 편집 진입점'을 다시 만드는 셈이다. 공개 화면에서 숨기기·다시
 * 공개하기는 상태가 아니라 노출 여부라 상세의 '위험 영역' 카드가 맡는다.
 */

// '목록'은 그 목록을 마지막으로 본 주소(검색·필터·페이지)로 돌아간다(MD-QA #21).
function BackLink() {
  const href = useAdminListReturnHref('/admin/matches');
  return (
    <AdminLinkButton
      href={href}
      variant="secondary"
      size="sm"
      icon={<ArrowLeft size={15} aria-hidden="true" />}
    >
      목록
    </AdminLinkButton>
  );
}

const MATCH_STATUS_OPTIONS = (['recruiting', 'closed', 'cancelled', 'archived'] as const).map((v) => ({
  value: v,
  label: STATUS_META[v]?.label ?? v,
}));

export default function AdminMatchDetailPage() {
  const params = useParams<{ id: string }>();
  const matchId = params.id;
  const { data: match, isPending, isError, error, refetch } = useV1AdminMatch(matchId);
  const changeStatusMutation = useV1ChangeMatchStatus();
  const canWrite = useAdminCanWrite();
  const { toasts, showToast } = useAdminToast();
  const [statusModalOpen, setStatusModalOpen] = useState(false);

  function handleStatusSubmit(status: string, reason: string) {
    if (!match) return;
    changeStatusMutation.mutate(
      { id: match.matchId, status, reason },
      {
        onSuccess: () => {
          setStatusModalOpen(false);
          showToast('매치 상태를 변경했어요.', 'success');
          void refetch();
        },
        onError: (err) => {
          showToast(extractOperatorErrorMessage(err, '상태 변경에 실패했어요.'), 'error');
        },
      },
    );
  }

  if (isPending) {
    return <AdminDetailSkeleton />;
  }

  if (isError || !match) {
    return (
      <>
        <AdminPageHeader eyebrow="플랫폼 · 매치" title="매치 상세" action={<BackLink />} />
        <AdminEmpty
          title="매치 정보를 불러오지 못했어요"
          description={extractOperatorErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
          action={
            <AdminButton
              variant="primary"
              onClick={() => void refetch()}
            >
              다시 시도
            </AdminButton>
          }
        />
      </>
    );
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="플랫폼 · 매치"
        title="매치 상세"
        description={match.title}
        action={<BackLink />}
      />

      <div className="tm-content-enter grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="flex min-w-0 flex-col gap-4" aria-label="매치 상세 정보">
          <AdminMatchHiddenBanner match={match} />
          <article className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-muted)]">
                  <Users size={16} aria-hidden="true" />
                  매치
                </div>
                <h2 className="mt-2 break-words text-[length:var(--font-size-subhead)] font-bold text-[var(--text-strong)]">{match.title}</h2>
                <p className="mt-1 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">{match.sportName} · {match.placeName}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <AdminStatusPill status={match.status} />
                {match.hiddenAt ? <AdminVisibilityBadge isPublic={false} /> : null}
                {canWrite ? (
                  <AdminButton
                    variant="secondary"
                    size="sm"
                    disabled={Boolean(match.hiddenAt)}
                    title={match.hiddenAt ? '숨긴 매치는 다시 공개한 뒤 상태를 바꿀 수 있어요.' : undefined}
                    onClick={() => setStatusModalOpen(true)}
                  >
                    상태 변경
                  </AdminButton>
                ) : null}
              </div>
            </div>

            <dl className="mt-5 grid grid-cols-1 border-t border-[var(--list-row-border)] sm:grid-cols-2 sm:gap-x-6">
              <DetailField label="매치 ID" value={match.matchId} />
              <DetailField label="종목" value={match.sportName} />
              <DetailField label="장소" value={match.placeName} />
              <DetailField label="지역" value={match.regionName} />
              <DetailField label="시작" value={formatAdminDateTime(match.startAt)} />
              <DetailField label="신청 마감" value={formatAdminDateTime(match.deadlineAt)} />
              <DetailField
                label="호스트"
                value={
                  <Link className="text-[var(--blue700)] hover:underline" href={`/admin/users/${encodeURIComponent(match.hostUserId)}`}>
                    {match.hostName}
                  </Link>
                }
              />
              <DetailField label="생성일" value={formatAdminDateTime(match.createdAt)} />
            </dl>
          </article>

          <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5" aria-label="매치 소개">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">소개</h2>
            {match.description?.trim() ? (
              <p className="mt-4 whitespace-pre-wrap break-words text-[length:var(--font-size-body-sm)] leading-relaxed text-[var(--text-body)]">
                {match.description}
              </p>
            ) : (
              <p className="mt-3 border-t border-[var(--list-row-border)] py-6 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
                호스트가 입력한 소개가 없어요.
              </p>
            )}
          </section>
        </section>

        <aside className="flex flex-col gap-4" aria-label="매치 운영 요약">
          <section className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">운영 요약</h2>
            <dl className="mt-3 divide-y divide-[var(--list-row-border)]">
              <SummaryRow icon={<Users size={16} />} label="참가 인원" value={`${match.participantCount}/${match.maxParticipants}명`} />
              <SummaryRow icon={<UserRound size={16} />} label="신청" value={`${match.applicationCount}건`} />
            </dl>
            <AdminLinkButton
              href={`/admin/users/${encodeURIComponent(match.hostUserId)}`}
              variant="secondary"
              className="mt-4 w-full text-[var(--blue700)]"
            >
              호스트 회원 상세 보기
            </AdminLinkButton>
          </section>

          <AdminMatchVisibilityCard match={match} canWrite={canWrite} onToast={showToast} />
        </aside>
      </div>

      <AdminReasonModal
        open={statusModalOpen}
        title="매치 상태 변경"
        currentStatus={MATCH_STATUS_OPTIONS.some((option) => option.value === match.status) ? match.status : undefined}
        statusOptions={MATCH_STATUS_OPTIONS}
        onSubmit={handleStatusSubmit}
        onClose={() => {
          if (!changeStatusMutation.isPending) setStatusModalOpen(false);
        }}
        pending={changeStatusMutation.isPending}
      />

      <AdminToasts toasts={toasts} />
    </>
  );
}

function DetailField({ label, value }: { label: string; value: ReactNode }) {
  const isEmpty = value === null || value === undefined || value === '';
  return (
    <div className="min-w-0 border-b border-[var(--list-row-border)] py-3">
      <dt className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-1 break-words text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
        {isEmpty ? '-' : value}
      </dd>
    </div>
  );
}

function SummaryRow({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string | number | null | undefined;
}) {
  const isEmpty = value === null || value === undefined || value === '';
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-[length:var(--font-size-body-sm)]">
      <dt className="flex min-w-0 items-center gap-2 text-[var(--text-muted)]">
        <span className="shrink-0 text-[var(--text-muted)]" aria-hidden="true">{icon}</span>
        <span className="truncate">{label}</span>
      </dt>
      <dd className="shrink-0 font-bold tabular-nums text-[var(--text-strong)]">
        {isEmpty ? '-' : value}
      </dd>
    </div>
  );
}
