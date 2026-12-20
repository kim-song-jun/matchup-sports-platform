'use client';

import Link from 'next/link';
import { useId } from 'react';

interface TournamentFlowNavProps {
  prev: { href: string; label: string };
  next?: {
    href: string;
    label: string;
    enabled: boolean;
    disabledHint?: string;
  };
}

function withDirectionalParticle(label: string): string {
  const lastCharacter = label.trim().at(-1);
  if (!lastCharacter) return `${label}로`;

  const codePoint = lastCharacter.charCodeAt(0);
  if (codePoint < 0xac00 || codePoint > 0xd7a3) return `${label}로`;

  const finalConsonantIndex = (codePoint - 0xac00) % 28;
  const particle = finalConsonantIndex !== 0 && finalConsonantIndex !== 8 ? '으로' : '로';
  return `${label}${particle}`;
}

/**
 * 대회 서브 페이지 하단 이전/다음 흐름 네비게이터.
 * tm-btn 기반으로 앱 전체 버튼 스타일과 통일.
 */
export function TournamentFlowNav({ prev, next }: TournamentFlowNavProps) {
  const labelId = useId();
  const hintId = useId();
  return (
    <nav
      style={{
        display: 'flex',
        gap: 8,
        alignItems: 'flex-start',
        padding: '12px 20px 24px',
        borderTop: '1px solid var(--grey100)',
        marginTop: 8,
      }}
      aria-label="대회 페이지 이동"
    >
      {/* 이전 — ghost 스타일 */}
      <Link
        href={prev.href}
        className="tm-btn tm-btn-md tm-btn-ghost"
        style={{ flexShrink: 0, gap: 8 }}
        aria-label={`${withDirectionalParticle(prev.label)} 이동`}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m15 6-6 6 6 6" />
        </svg>
        {prev.label}
      </Link>

      {/* 다음 — primary / disabled */}
      {next && next.enabled ? (
        <Link
          href={next.href}
          className="tm-btn tm-btn-md tm-btn-primary"
          style={{ flex: 1, justifyContent: 'space-between' }}
          aria-label={`${withDirectionalParticle(next.label)} 이동`}
        >
          <span>{next.label}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </Link>
      ) : next && !next.enabled ? (
        // The reason sits outside the disabled button: .tm-btn:disabled halves everything inside it,
        // which put the hint at 1.5:1.
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <button
            type="button"
            disabled
            className="tm-btn tm-btn-md tm-btn-primary"
            style={{ justifyContent: 'space-between' }}
            aria-labelledby={labelId}
            aria-describedby={next.disabledHint ? hintId : undefined}
          >
            <span id={labelId}>{next.label}</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </button>
          {next.disabledHint && (
            <span id={hintId} className="tm-text-caption" style={{ paddingInline: 4 }}>{next.disabledHint}</span>
          )}
        </div>
      ) : null}
    </nav>
  );
}
