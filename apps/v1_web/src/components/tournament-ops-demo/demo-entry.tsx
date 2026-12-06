'use client';

import { usePathname } from 'next/navigation';
import { ArrowRight, Play } from 'lucide-react';
import { AdminLinkButton } from '@/components/admin/admin-button';
import { FIELD_DEMO_PATH } from '@/lib/field-console-demo';
import { DEMO_PATH } from '@/lib/tournament-ops-demo';
import { rememberDemoReturnPath } from './demo-return-link';

/** 로그인 없이 경기 콘솔을 연습해 보는 한 줄 안내. 실제 대회에는 영향이 없다. */
export function TournamentOpsDemoEntry() {
  const pathname = usePathname();
  return (
    <section
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] px-4 py-3"
      aria-label="경기 콘솔 체험"
    >
      <p className="text-[length:var(--font-size-label)] leading-snug text-[var(--text-muted)]">
        로그인 없이 5분 연습해요. 실제 대회와는 상관없어요.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <AdminLinkButton
          variant="secondary"
          href={FIELD_DEMO_PATH}
          onClick={() => rememberDemoReturnPath(pathname)}
          icon={<Play size={16} aria-hidden="true" />}
        >
          경기 콘솔 연습하기
        </AdminLinkButton>
        <AdminLinkButton
          variant="ghost"
          href={`${DEMO_PATH}#demo-guide`}
          onClick={() => rememberDemoReturnPath(pathname)}
        >
          주요 기능 보기
          <ArrowRight size={16} aria-hidden="true" />
        </AdminLinkButton>
      </div>
    </section>
  );
}
