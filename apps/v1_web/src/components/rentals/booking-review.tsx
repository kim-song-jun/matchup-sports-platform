'use client';

import { useState } from 'react';
import { useToast } from '@/components/v1-ui/toast';
import { useReviewRental } from '@/hooks/use-v1-rental';
import { extractErrorMessage } from '@/lib/error-message';
import { REVIEW_MAX_TAGS, REVIEW_TAGS, type RentalUserBooking } from '@/types/rental';
import styles from './rentals.module.css';
import extra from './venue-extras.module.css';

/** 이용을 마친 예약에서 구장 후기(좋았던 점 최대 3개)를 남긴다. 남긴 뒤에는 고른 말머리만 보여 준다. */
export function BookingReview({ booking }: { booking: Pick<RentalUserBooking, 'id' | 'review' | 'canReview'> }) {
  const [picked, setPicked] = useState<string[]>([]);
  const review = useReviewRental();
  const { showToast, toast } = useToast();
  if (booking.review) {
    return (
      <div className={extra.reviewBox}>
        <b>남긴 후기</b>
        <div className={extra.tagRow}>{booking.review.tags.map((tag) => <span key={tag} className="tm-chip tm-chip-active">{tag}</span>)}</div>
      </div>
    );
  }
  if (!booking.canReview) return null;
  const flip = (tag: string) => setPicked((now) => (now.includes(tag) ? now.filter((t) => t !== tag) : now.length < REVIEW_MAX_TAGS ? [...now, tag] : now));
  return (
    <div className={extra.reviewBox}>
      <b>이 구장은 어땠나요?</b>
      <p>좋았던 점을 {REVIEW_MAX_TAGS}개까지 골라 주세요. 다음 팀이 구장을 고를 때 보여요.</p>
      <div className={extra.tagChoices}>
        {REVIEW_TAGS.map((tag) => (
          <button key={tag} type="button" className={`tm-chip${picked.includes(tag) ? ' tm-chip-active' : ''}`} aria-pressed={picked.includes(tag)} onClick={() => flip(tag)}>{tag}</button>
        ))}
      </div>
      <button
        type="button"
        className={`tm-btn tm-btn-md tm-btn-primary tm-btn-block`}
        disabled={picked.length === 0 || review.isPending}
        onClick={() => review.mutate({ id: booking.id, tags: picked }, { onSuccess: () => showToast('후기를 남겼어요'), onError: (error) => showToast(extractErrorMessage(error, '후기를 남기지 못했어요.'), 'info') })}
      >
        후기 남기기
      </button>
      {toast}
    </div>
  );
}
