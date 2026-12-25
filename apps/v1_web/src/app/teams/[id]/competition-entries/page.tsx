import { redirect } from 'next/navigation';

/** 대회·리그 관리 목록은 팀 상세의 경기 관리 탭으로 합쳐졌다(2026-12-24) — 저장해 둔 옛 주소만 이어 준다. */
export default async function TeamCompetitionEntriesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/teams/${encodeURIComponent(id)}?tab=manage`);
}
