import type { V1InquiryRelatedType } from '@/types/api';

/** 신고 양식이 이름을 불러와 보여 줄 수 있는 대상 종류. */
type ReportTargetType = Extract<V1InquiryRelatedType, 'user' | 'team' | 'match' | 'team_match'>;

export type ReportTarget =
  | { type: 'user' | 'team'; id: string; from?: undefined; reviewId?: undefined }
  /** 후기 카드에서 열었으면 신고 대상은 그 후기이고, 양식에는 후기를 남긴 사용자·팀을 보여 준다. */
  | { type: 'user' | 'team'; id: string; from: 'review'; reviewId: string }
  | { type: 'match' | 'team_match'; id: string; from?: undefined; reviewId?: undefined };

const TARGET_TYPES: readonly ReportTargetType[] = ['user', 'team', 'match', 'team_match'];

// 서버 DTO 의 `relatedId` 상한(80자)과 같다. 식별자에 쓰이지 않는 글자는 받지 않는다 — 어드민 링크도 같은 패턴으로 거른다.
export const REPORT_TARGET_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

type QueryRecord = Readonly<Record<string, string | string[] | undefined>>;

/** `/my/inquiries/new` 가 받는 주소 꼬리표. 신고 진입점과 양식이 같은 계약을 쓴다. */
export function buildReportHref(target: ReportTarget): string {
  const query = new URLSearchParams({ category: 'report', relatedType: target.type, relatedId: target.id });
  if (target.from === 'review') {
    query.set('from', 'review');
    query.set('reviewId', target.reviewId);
  }
  return `/my/inquiries/new?${query.toString()}`;
}

/** 주소 꼬리표에서 신고 대상을 읽는다. 신고가 아니거나 모르는 종류·잘못된 식별자면 null 이다. */
export function parseReportTarget(query: QueryRecord): ReportTarget | null {
  if (query.category !== 'report') return null;
  const type = TARGET_TYPES.find((candidate) => candidate === query.relatedType);
  const id = query.relatedId;
  if (!type || typeof id !== 'string' || !REPORT_TARGET_ID_PATTERN.test(id)) return null;
  // 후기는 사용자·팀 대상이라 매치 주소에 `from=review` 가 붙어 와도 후기 문구를 쓰지 않는다.
  // 후기 식별자가 없거나 잘못됐으면 후기에서 연 신고가 아니라 그 사용자·팀 신고다.
  const reviewId = query.reviewId;
  if (query.from === 'review' && (type === 'user' || type === 'team') && typeof reviewId === 'string' && REPORT_TARGET_ID_PATTERN.test(reviewId)) {
    return { type, id, from: 'review', reviewId };
  }
  return { type, id };
}

/** `POST /inquiries` 에 실을 대상. 후기에서 연 신고는 후기 자체가 대상이라 후기 id 를 보낸다. */
export function reportRelatedFields(target: ReportTarget): { relatedType: V1InquiryRelatedType; relatedId: string } {
  return target.from === 'review'
    ? { relatedType: 'review', relatedId: target.reviewId }
    : { relatedType: target.type, relatedId: target.id };
}

const TYPE_LABEL: Record<ReportTargetType, string> = {
  user: '사용자',
  team: '팀',
  match: '매치',
  team_match: '팀매치',
};

const ORIGIN_LABEL: Record<ReportTargetType, string> = {
  user: '프로필',
  team: '팀 화면',
  match: '매치 화면',
  team_match: '팀매치 화면',
};

/** 메뉴 항목 글자 — 후기 카드에서는 후기를 가리킨다. */
export function reportActionLabel(target: ReportTarget): string {
  return target.from === 'review' ? '이 후기 신고하기' : `이 ${TYPE_LABEL[target.type]} 신고하기`;
}

/** 신고 양식의 대상 카드 보조 글자. */
export function reportTargetSubLabel(target: ReportTarget): string {
  const origin = target.from === 'review' ? '후기' : ORIGIN_LABEL[target.type];
  return `${TYPE_LABEL[target.type]} · ${origin}에서 신고`;
}

const TITLE_MAX = 80;

/** 양식 제목 칸의 기본값 — 서버 제목 상한(80자) 안에 이름을 잘라 넣는다. */
export function reportDefaultTitle(target: ReportTarget, name: string): string {
  const suffix = target.from === 'review' ? '님이 남긴 후기 신고' : ' 신고';
  return `${name.slice(0, TITLE_MAX - suffix.length)}${suffix}`;
}
