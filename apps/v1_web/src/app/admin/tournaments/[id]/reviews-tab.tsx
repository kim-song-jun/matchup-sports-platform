'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Star } from 'lucide-react';
import { isOptimizableImagePath, publicAssetPath } from '@/lib/assets';
import { useV1AdminTournamentReviews, useV1HideReview, useV1UnhideReview } from '@/hooks/admin/use-v1-admin-tournaments';
import type { V1AdminTournamentReview } from '@/types/api';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { AdminButton, AdminEmpty, AdminListSkeleton, AdminSearchInput, AdminStatusPill } from '@/components/admin';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { PaginationBar } from '@/components/v1-ui/pagination-bar';
import { formatDate } from './tournament-admin-shared';
import {
  SimpleModal,
  textareaCls,
} from './tournament-detail-shared';


// ── ReviewsTab (리뷰 모더레이션) ──────────────────────────────────────────

const REVIEWS_PAGE_SIZE = 10;

type VisibilityFilter = 'all' | 'visible' | 'hidden';

export function ReviewsTab({
  tournamentId,
  canWrite,
  showToast,
}: {
  tournamentId: string;
  canWrite: boolean;
  showToast: (msg: string, v?: 'success' | 'error') => void;
}) {
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>('all');
  const [hideTarget, setHideTarget] = useState<V1AdminTournamentReview | null>(null);
  const [hideReason, setHideReason] = useState('');
  const { confirm: confirmDialog, ConfirmModal } = useConfirm();

  const { data, isPending, isError, error, refetch, isFetching } = useV1AdminTournamentReviews(
    tournamentId,
    { page, pageSize: REVIEWS_PAGE_SIZE, search: search || undefined },
  );
  const hideReview = useV1HideReview(tournamentId);
  const unhideReview = useV1UnhideReview(tournamentId);

  const reviews = data?.items ?? [];
  const filteredReviews = reviews.filter((review) => {
    if (visibilityFilter === 'visible') return !review.hiddenAt;
    if (visibilityFilter === 'hidden') return Boolean(review.hiddenAt);
    return true;
  });
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / REVIEWS_PAGE_SIZE));

  const handleVisibilityChange = (nextFilter: VisibilityFilter) => {
    setVisibilityFilter(nextFilter);
    setPage(1);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const closeHideModal = () => {
    if (hideReview.isPending) return;
    setHideTarget(null);
    setHideReason('');
  };

  const handleHideConfirm = () => {
    if (!hideTarget) return;
    hideReview.mutate(
      { reviewId: hideTarget.id, reason: hideReason.trim() || undefined },
      {
        onSuccess: (res) => {
          showToast(res.alreadyHidden ? '이미 숨겨진 리뷰예요.' : '리뷰를 숨겼어요.', 'success');
          setHideTarget(null);
          setHideReason('');
        },
        onError: (err) => showToast(extractOperatorErrorMessage(err, '처리에 실패했어요.'), 'error'),
      },
    );
  };

  const handleUnhide = async (review: V1AdminTournamentReview) => {
    const ok = await confirmDialog({
      title: '리뷰를 다시 공개할까요?',
      message: `${review.authorNickname}님의 리뷰가 참가자에게 다시 보여요.`,
      confirmLabel: '공개로 전환',
    });
    if (!ok) return;
    unhideReview.mutate(
      { reviewId: review.id },
      {
        onSuccess: (res) => {
          showToast(res.alreadyVisible ? '이미 공개된 리뷰예요.' : '리뷰를 다시 공개했어요.', 'success');
        },
        onError: (err) => showToast(extractOperatorErrorMessage(err, '처리에 실패했어요.'), 'error'),
      },
    );
  };

  return (
    <div className="tm-content-enter">
      <div className="mb-4">
        <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">리뷰 관리</h3>
        <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mt-0.5">
          숨긴 리뷰는 사용자에게 안 보여요.
        </p>
      </div>

      {!canWrite && (
        <p
          className="mb-4 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]"
          role="status"
        >
          조회 전용 권한으로 접속했어요. 리뷰를 숨기거나 다시 공개하려면 운영 권한이 필요해요.
        </p>
      )}

      <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 mb-4">
        <AdminSearchInput
          id="review-search"
          label="리뷰 검색"
          placeholder="작성자, 팀명, 후기 내용으로 검색"
          value={searchInput}
          onChange={setSearchInput}
          className="flex-1"
        />
        <AdminButton type="submit" variant="secondary" size="md">
          검색
        </AdminButton>
      </form>

      <div role="group" aria-label="리뷰 공개 상태 필터" className="flex flex-wrap gap-2 mb-4">
        {([
          ['all', '전체'],
          ['visible', '공개'],
          ['hidden', '숨김'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={visibilityFilter === key}
            onClick={() => handleVisibilityChange(key)}
            className={`tm-chip ${visibilityFilter === key ? 'tm-chip-active' : ''}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 수제 스켈레톤·에러 블록이 공용 컴포넌트의 분기를 마크업까지 복제하고 있었다 —
          표준(AdminListSkeleton / AdminEmpty+재시도)으로 교체. 리뷰 카드 자체는 아바타·
          별점·사진이 있는 도메인 카드라 AdminCardList 로 뭉개지 않고 유지한다. */}
      {isPending ? (
        <div className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] overflow-hidden">
          <AdminListSkeleton rows={4} />
        </div>
      ) : isError ? (
        <div className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] overflow-hidden">
          <AdminEmpty
            title="리뷰를 불러오지 못했어요"
            description={extractOperatorErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
            action={
              <AdminButton variant="secondary" size="md" onClick={() => void refetch()}>
                다시 시도
              </AdminButton>
            }
          />
        </div>
      ) : (
        <>
          {filteredReviews.length === 0 ? (
            <div className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] overflow-hidden">
              <AdminEmpty
                title={
                  totalPages > 1 && visibilityFilter !== 'all'
                    ? '현재 페이지에서 조건에 맞는 리뷰가 없어요'
                    : search || visibilityFilter !== 'all'
                      ? '조건에 맞는 리뷰가 없어요'
                      : '등록된 리뷰가 없어요'
                }
                description={
                  totalPages > 1 && visibilityFilter !== 'all'
                    ? '다른 페이지를 확인해 보세요.'
                    : search
                      ? '다른 검색어로 다시 시도해보세요.'
                      : undefined
                }
              />
            </div>
          ) : (
            <>
              <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-2">
                총 {total}개{visibilityFilter !== 'all' && totalPages > 1 ? ` · 현재 페이지 ${filteredReviews.length}개 표시` : ''}
              </p>
              <div className="flex flex-col gap-3" style={{ opacity: isFetching ? 0.6 : 1 }}>
                {filteredReviews.map((review) => (
                  <ReviewModerationCard
                    key={review.id}
                    review={review}
                    canWrite={canWrite}
                    onHide={() => { setHideTarget(review); setHideReason(''); }}
                    onUnhide={() => void handleUnhide(review)}
                    unhidePending={unhideReview.isPending}
                  />
                ))}
              </div>
            </>
          )}

          {/* 수제 Prev/Next 페이저는 공용 PaginationBar 가 막으려던 접근성 회귀(범위
              텍스트·aria-current·생략구간)를 그대로 재현하고 있었다 — 공용 바로 교체.
              필터링으로 현재 페이지가 0건이어도 total > pageSize 이면 페이저를 유지해 2페이지 이후가 갇히지 않게 한다. */}
          {totalPages > 1 && (
            <PaginationBar
              page={page}
              totalPages={totalPages}
              total={total}
              limit={REVIEWS_PAGE_SIZE}
              onPageChange={setPage}
              loading={isFetching}
              label="리뷰 목록 페이지"
            />
          )}
        </>
      )}

      <SimpleModal
        open={!!hideTarget}
        title="리뷰 숨기기"
        onClose={closeHideModal}
        pending={hideReview.isPending}
      >
        <div className="flex flex-col gap-3">
          <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">
            이 리뷰를 사용자에게 숨길까요? 숨긴 리뷰는 관리자만 볼 수 있어요.
          </p>
          <div className="flex flex-col gap-2">
            <label htmlFor="hide-reason" className="text-[length:var(--font-size-label)] text-[var(--text-strong)]">숨김 사유 (선택)</label>
            <textarea
              id="hide-reason"
              value={hideReason}
              onChange={(e) => setHideReason(e.target.value)}
              disabled={hideReview.isPending}
              rows={3}
              maxLength={200}
              placeholder="예: 욕설/비방 신고 접수"
              className={textareaCls}
            />
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] text-right">{hideReason.length}/200</p>
          </div>
          <div className="flex gap-2 mt-1">
            <AdminButton
              variant="secondary"
              size="md"
              onClick={closeHideModal}
              disabled={hideReview.isPending}
              className="flex-1"
            >
              취소
            </AdminButton>
            <AdminButton
              variant="danger"
              size="md"
              onClick={handleHideConfirm}
              disabled={hideReview.isPending}
              className="flex-1"
            >
              {hideReview.isPending ? '처리 중…' : '숨기기'}
            </AdminButton>
          </div>
        </div>
      </SimpleModal>
      {ConfirmModal}
    </div>
  );
}

// ── ReviewsTab 카드 컴포넌트 ────────────────────────────────────────────────

function ReviewModerationCard({
  review,
  canWrite,
  onHide,
  onUnhide,
  unhidePending,
}: {
  review: V1AdminTournamentReview;
  canWrite: boolean;
  onHide: () => void;
  onUnhide: () => void;
  unhidePending: boolean;
}) {
  const isHidden = !!review.hiddenAt;
  const photoUrls = review.photoUrls ?? [];

  return (
    <div className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4">
      <div className="flex items-start gap-3">
        <UserAvatar imageUrl={review.authorProfileImageUrl} size={36} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] truncate">{review.authorNickname}</p>
            {review.teamName && (
              <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] truncate">· {review.teamName}</span>
            )}
            {isHidden && <AdminStatusPill status="archived" label="숨김" />}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="inline-flex items-center gap-0.5" aria-label={`별점 ${review.rating}점`}>
              {Array.from({ length: 5 }).map((_, i) => (
                <Star
                  key={i}
                  size={13}
                  aria-hidden="true"
                  className={i < review.rating ? 'fill-[var(--orange500)] stroke-[var(--orange500)]' : 'fill-none stroke-[var(--grey300)]'}
                />
              ))}
            </span>
            <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{formatDate(review.createdAt)}</span>
          </div>
        </div>
      </div>

      {review.comment && (
        <p className="text-[length:var(--font-size-label)] text-[var(--text-body)] mt-3 leading-relaxed whitespace-pre-wrap break-words">
          {review.comment}
        </p>
      )}

      {photoUrls.length > 0 && (
        <div className="flex gap-2 mt-3 flex-wrap">
          {photoUrls.map((url) => (
            <a
              key={url}
              href={publicAssetPath(url)}
              target="_blank"
              rel="noreferrer"
              className="block w-14 h-14 rounded-lg overflow-hidden border border-[var(--border)] shrink-0"
            >
              <Image
                src={publicAssetPath(url)}
                unoptimized={!isOptimizableImagePath(url)}
                alt=""
                loading="lazy"
                width={56}
                height={56}
                className="w-full h-full object-cover"
              />
            </a>
          ))}
        </div>
      )}

      {isHidden && review.hiddenReason && (
        <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mt-3 bg-[var(--card-surface)] border border-[var(--border)] rounded-lg px-3 py-2">
          숨김 사유: {review.hiddenReason}
        </p>
      )}

      {canWrite && (
        <div className="mt-3 flex justify-end">
          {isHidden ? (
            <AdminButton
              variant="accent"
              size="sm"
              onClick={onUnhide}
              disabled={unhidePending}
              className="w-full sm:w-auto"
            >
              {unhidePending ? '처리 중…' : '공개로 전환'}
            </AdminButton>
          ) : (
            <AdminButton
              variant="danger"
              size="sm"
              onClick={onHide}
              className="w-full sm:w-auto"
            >
              숨기기
            </AdminButton>
          )}
        </div>
      )}
    </div>
  );
}
