'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Search, Star } from 'lucide-react';
import { isOptimizableImagePath, publicAssetPath } from '@/lib/assets';
import { useV1AdminTournamentReviews, useV1HideReview, useV1UnhideReview } from '@/hooks/use-v1-api';
import type { V1AdminTournamentReview } from '@/types/api';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { extractErrorMessage } from '@/lib/error-message';
import { AdminEmpty, AdminListSkeleton } from '@/components/admin';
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
        onError: (err) => showToast(extractErrorMessage(err, '처리에 실패했어요.'), 'error'),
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
        onError: (err) => showToast(extractErrorMessage(err, '처리에 실패했어요.'), 'error'),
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
          className="tm-on-tint mb-4 rounded-xl bg-[var(--surface-soft)] px-4 py-3 text-xs text-[var(--text-muted)]"
          role="status"
        >
          조회 전용 권한으로 접속했어요. 리뷰를 숨기거나 다시 공개하려면 운영 권한이 필요해요.
        </p>
      )}

      <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 mb-4">
        <div className="relative flex-1">
          <label htmlFor="review-search" className="sr-only">리뷰 검색</label>
          <span
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
            aria-hidden="true"
          >
            <Search size={16} />
          </span>
          <input
            id="review-search"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="작성자, 팀명, 후기 내용으로 검색"
            className="w-full h-[40px] pl-9 pr-3 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] bg-[var(--surface-soft)] border border-transparent rounded-xl text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none focus:bg-[var(--card-surface)] focus:border-[var(--blue500)] focus:ring-2 focus:ring-blue-500/15 transition-colors"
          />
        </div>
        <button
          type="submit"
          className="tm-btn tm-btn-md tm-btn-neutral"
        >
          검색
        </button>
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
            onClick={() => setVisibilityFilter(key)}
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
            description={extractErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
              action={
              <button
                type="button"
                onClick={() => void refetch()}
                className="tm-btn tm-btn-md tm-btn-outline"
              >
                다시 시도
              </button>
            }
          />
        </div>
      ) : filteredReviews.length === 0 ? (
        <div className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] overflow-hidden">
          <AdminEmpty
            title={search || visibilityFilter !== 'all' ? '조건에 맞는 리뷰가 없어요' : '등록된 리뷰가 없어요'}
            description={search ? '다른 검색어로 다시 시도해보세요.' : undefined}
          />
        </div>
      ) : (
        <>
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-2">총 {total}개</p>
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

          {/* 수제 Prev/Next 페이저는 공용 PaginationBar 가 막으려던 접근성 회귀(범위
              텍스트·aria-current·생략구간)를 그대로 재현하고 있었다 — 공용 바로 교체. */}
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
            <button
              type="button"
              onClick={closeHideModal}
              disabled={hideReview.isPending}
              className="tm-on-tint flex-1 h-[44px] rounded-xl text-[length:var(--font-size-label)] text-[var(--text-muted)] bg-[var(--surface-soft)] hover:bg-[var(--grey300)] transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              취소
            </button>
            <button
              type="button"
              onClick={handleHideConfirm}
              disabled={hideReview.isPending}
              className="tm-btn tm-btn-md tm-btn-danger flex-1"
            >
              {hideReview.isPending ? '처리 중…' : '숨기기'}
            </button>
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
    <div
      className={[
        'rounded-xl border p-4',
        isHidden ? 'tm-on-tint bg-[var(--surface-soft)] border-[var(--list-row-border)]' : 'bg-[var(--card-surface)] border-[var(--list-row-border)]',
      ].join(' ')}
    >
      <div className="flex items-start gap-3">
        <UserAvatar imageUrl={review.authorProfileImageUrl} size={36} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] truncate">{review.authorNickname}</p>
            {review.teamName && (
              <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] truncate">· {review.teamName}</span>
            )}
            {isHidden && (
              <span className="inline-flex items-center h-5 px-2 rounded-full bg-[var(--card-surface)] border border-[var(--border)] text-[var(--text-muted)] text-[length:var(--font-size-caption)] font-semibold">
                숨김
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="inline-flex items-center gap-0.5" aria-label={`별점 ${review.rating}점`}>
              {Array.from({ length: 5 }).map((_, i) => (
                <Star
                  key={i}
                  size={13}
                  aria-hidden="true"
                  className={i < review.rating ? 'fill-[var(--orange500)] stroke-[var(--orange500)]' : 'fill-none stroke-gray-300'}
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
            <button
              type="button"
              onClick={onUnhide}
              disabled={unhidePending}
              className="tm-btn tm-btn-sm tm-btn-outline w-full sm:w-auto text-[var(--blue700)]"
            >
              {unhidePending ? '처리 중…' : '공개로 전환'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onHide}
              className="tm-btn tm-btn-sm tm-btn-danger w-full sm:w-auto"
            >
              숨기기
            </button>
          )}
        </div>
      )}
    </div>
  );
}
