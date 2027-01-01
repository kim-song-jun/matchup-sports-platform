import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

// 디자인 없는 테스트 화면 — 개발 환경과 alpha(V1_ENABLE_RENTAL_TEST=true)에서만 열고 운영에서는 404로 차단한다.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '대관 테스트', robots: { index: false, follow: false } };

export default function RentalTestLayout({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV === 'production' && process.env.V1_ENABLE_RENTAL_TEST !== 'true') {
    notFound();
  }
  return children;
}
