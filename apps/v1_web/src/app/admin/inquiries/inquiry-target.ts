import { REPORT_TARGET_ID_PATTERN } from '@/lib/report-target';
import type { V1InquiryRelatedType } from '@/types/api';

const ADMIN_TARGET_ROUTES: Partial<Record<V1InquiryRelatedType, { label: string; path: string }>> = {
  user: { label: '사용자', path: '/admin/users' },
  team: { label: '팀', path: '/admin/teams' },
  match: { label: '매치', path: '/admin/matches' },
  team_match: { label: '팀매치', path: '/admin/team-matches' },
};

/** 문의에 연결된 대상의 어드민 상세 링크. 어드민에 상세가 없는 종류(결제·컨택 등)이거나 식별자가 경로로 쓸 수 없는 글자를 가지면(`.`·`..`·`a/b` 등) null 이다. */
export function inquiryTargetLink(
  relatedType: V1InquiryRelatedType | null,
  relatedId: string | null,
): { label: string; href: string } | null {
  const route = relatedType ? ADMIN_TARGET_ROUTES[relatedType] : undefined;
  if (!route || !relatedId || !REPORT_TARGET_ID_PATTERN.test(relatedId)) return null;
  return { label: route.label, href: `${route.path}/${relatedId}` };
}

/** 어드민 화면이 없어 링크 대신 식별자만 보여 줄 대상(후기). 식별자가 신고 패턴에 맞을 때만 만든다. */
export function inquiryTargetReference(
  relatedType: V1InquiryRelatedType | null,
  relatedId: string | null,
): { label: string; id: string } | null {
  if (relatedType !== 'review' || !relatedId || !REPORT_TARGET_ID_PATTERN.test(relatedId)) return null;
  return { label: '후기', id: relatedId };
}
