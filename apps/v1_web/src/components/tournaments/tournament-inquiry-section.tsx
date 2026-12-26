'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Instagram, Mail, MessageCircleQuestion } from 'lucide-react';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { isUnauthenticatedError } from '@/lib/api-client';
import { OFFICIAL_INSTAGRAM } from '@/lib/official-surfaces';
import { getCurrentRedirectPath, getLoginPathForRedirect } from '@/lib/session-storage';
import type { V1InquiryRelatedType } from '@/types/api';
import { TournamentInquiryModal } from './tournament-inquiry-modal';
import styles from './tournament-inquiry-section.module.css';

const TOURNAMENT_CONTACT = {
  instagramHandle: OFFICIAL_INSTAGRAM.handle,
  instagramUrl: OFFICIAL_INSTAGRAM.url,
  email: 'teameetsports@naver.com',
} as const;

type TournamentInquirySectionProps = {
  readonly tournamentId: string;
  readonly tournamentTitle: string;
  readonly relatedType?: V1InquiryRelatedType;
  readonly relatedId?: string;
  readonly targetLabel?: '대회' | '리그' | '경기';
  readonly showSponsorInquiry?: boolean;
};

export function TournamentInquirySection({
  tournamentId,
  tournamentTitle,
  relatedType = 'tournament',
  relatedId = tournamentId,
  targetLabel = '대회',
  showSponsorInquiry = targetLabel !== '경기',
}: TournamentInquirySectionProps) {
  const router = useRouter();
  const authMe = useV1AuthMe({ retry: false });
  const isGuest = authMe.isError && isUnauthenticatedError(authMe.error);
  const hasSessionError = authMe.isError && !isGuest;
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  const handleInquiryClick = () => {
    if (isGuest) {
      router.push(getLoginPathForRedirect(getCurrentRedirectPath()));
      return;
    }
    if (authMe.data) setOpen(true);
  };

  const inquiryLabel = authMe.isPending || authMe.isFetching
    ? '로그인 확인 중...'
    : isGuest
      ? '로그인 후 문의하기'
      : '문의하기';

  return (
    <section
      aria-label={`${targetLabel} 문의`}
      className={showSponsorInquiry ? styles.section : styles.plainSection}
    >
      {showSponsorInquiry ? (
        <>
          <div className={styles.header}>
            <h2 className={styles.heading}>{targetLabel} · 협찬 문의</h2>
            <p className={styles.lead}>
              참가·일정 문의는 로그인 후, 브랜드 협찬 및 공동 주관 제안은 로그인 없이 접수할 수 있어요.
            </p>
          </div>

          <div className={styles.actionRow}>
            <button
              type="button"
              onClick={handleInquiryClick}
              disabled={authMe.isPending || authMe.isFetching || hasSessionError}
              className={`tm-btn tm-btn-lg tm-btn-neutral ${styles.actionBtn}`}
            >
              <MessageCircleQuestion size={16} aria-hidden="true" />
              {inquiryLabel}
            </button>
            <Link href="/contact#hosting" className={`tm-btn tm-btn-lg tm-btn-primary ${styles.actionBtn}`}>
              협찬 문의
            </Link>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={handleInquiryClick}
          disabled={authMe.isPending || authMe.isFetching || hasSessionError}
          className="tm-btn tm-btn-lg tm-btn-outline tm-btn-block"
          style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
        >
          <MessageCircleQuestion size={18} aria-hidden="true" />
          {inquiryLabel}
        </button>
      )}
      {isGuest ? <p className={styles.memberNotice}>로그인하면 문의할 수 있어요.</p> : null}

      <div className={styles.contactList} aria-label={`${targetLabel} 문의 연락처`}>
        <a href={TOURNAMENT_CONTACT.instagramUrl} target="_blank" rel="noreferrer" className={styles.contactItem}>
          <Instagram size={18} aria-hidden="true" />
          <span>인스타그램</span>
          <strong>{TOURNAMENT_CONTACT.instagramHandle}</strong>
        </a>
        <a href={`mailto:${TOURNAMENT_CONTACT.email}`} className={styles.contactItem}>
          <Mail size={18} aria-hidden="true" />
          <span>이메일</span>
          <strong>{TOURNAMENT_CONTACT.email}</strong>
        </a>
      </div>

      {open ? (
        <TournamentInquiryModal
          tournamentId={tournamentId}
          tournamentTitle={tournamentTitle}
          relatedType={relatedType}
          relatedId={relatedId}
          targetLabel={targetLabel}
          authUser={authMe.data ?? null}
          isSessionChecking={authMe.isPending || authMe.isFetching}
          hasSessionError={hasSessionError}
          onRetrySession={() => authMe.refetch()}
          onClose={() => setOpen(false)}
          onSubmitted={() => {
            setOpen(false);
            setToast('문의가 접수됐어요. 운영팀 확인 후 답변드릴게요.');
          }}
        />
      ) : null}

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            left: '50%',
            bottom: 'max(24px, var(--v1-shell-safe-bottom))',
            transform: 'translateX(-50%)',
            zIndex: 10000,
            background: 'var(--text-strong)',
            color: 'var(--static-white)',
            padding: '12px 20px',
            borderRadius: 'var(--radius-pill)',
            fontSize: 13,
            fontWeight: 600,
            maxWidth: 'calc(100vw - 32px)',
            textAlign: 'center',
          }}
        >
          {toast}
        </div>
      ) : null}
    </section>
  );
}
