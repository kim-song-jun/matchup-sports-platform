import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// 디자인 없는 테스트 화면 — 검색에 잡히지 않게 하고, 메뉴에도 두지 않는다(주소를 아는 운영자만 연다).
export const metadata: Metadata = { title: '대관 테스트', robots: { index: false, follow: false } };

export default function RentalTestLayout({ children }: { children: ReactNode }) {
  return children;
}
