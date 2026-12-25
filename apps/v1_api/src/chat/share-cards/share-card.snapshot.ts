import { Prisma } from '@prisma/client';
import { maskContactNumbers } from '../../common/public-text';
import { isSafeImageUrl } from '../../common/safe-image-url';
import { CHAT_SHARE_KINDS } from './share-card.types';
import type { ChatShareCardView, ChatShareKind, StoredPlayerCardExtra, StoredShareCard } from './share-card.types';

const SHARE_LABEL: Record<ChatShareKind, string> = {
  team_schedule: '일정', match: '매치', team_match: '팀매치', team: '팀', team_invite: '초대', tournament: '대회', fixture: '경기', player_card: '선수 카드',
};

/** 알림 문구의 목적어(받침에 맞춘 조사까지). */
const SHARE_OBJECT: Record<ChatShareKind, string> = {
  team_schedule: '일정을', match: '매치를', team_match: '팀매치를', team: '팀을', team_invite: '초대를', tournament: '대회를', fixture: '경기를', player_card: '선수 카드를',
};

export const UNREADABLE_SHARE_BODY = '[공유] 볼 수 없는 항목이에요';

/** 공유 메시지의 `body`(목록 미리보기·신고·옛 경로가 읽는 대체 문구). */
export function shareMessageBody(card: Pick<ChatShareCardView, 'kind' | 'title'>): string {
  return `[${SHARE_LABEL[card.kind]}] ${card.title}`;
}

/**
 * 알림·푸시 문구는 보낼 때 알림함에 그대로 저장된다. 팀 일정은 나중에 공개 범위가 좁아지거나 받은 사람이 팀을 나갈 수 있어
 * 제목을 싣지 않는다. 나머지는 공개 대상이라 제목을 싣는다.
 */
export function shareNotificationText(card: Pick<StoredShareCard, 'kind' | 'title'>): string {
  return card.kind === 'team_schedule' ? '일정을 공유했어요' : `${SHARE_OBJECT[card.kind]} 공유했어요 · ${card.title}`.slice(0, 120);
}

/**
 * 주소를 붙여넣어 카드가 된 메시지의 알림·푸시 문구. 원문 주소(초대 토큰이 들어 있을 수 있다)는 싣지 않고, 팀 일정만 제목도 싣지 않는다.
 */
export function linkShareNotificationText(card: Pick<StoredShareCard, 'kind' | 'title'>): string {
  return card.kind === 'team_schedule' ? shareNotificationText(card) : shareMessageBody(card).slice(0, 120);
}

/**
 * 내보내는 메시지 문구. 공유 메시지는 저장된 `body` 가 보낼 때의 원문 제목이라 카드를 읽지 못하면(손상된 스냅숏) 그 본문을
 * 쓰지 않고 일반 문구로 닫는다.
 */
export function visibleMessageText(messageType: string, shown: Pick<ChatShareCardView, 'kind' | 'title'> | null, body: string): string {
  if (messageType !== 'share') return body;
  return shown ? shareMessageBody(shown) : UNREADABLE_SHARE_BODY;
}

const SAME_ORIGIN_PATH = /^\/(?!\/)[^\s\\\u0000-\u001f\u007f]*$/u;

/** 같은 출처의 절대 경로만 — 브라우저는 `//host`·`/\host`·`/<탭>/host` 를 다른 호스트로 읽는다. */
export function isSameOriginPath(value: string): boolean {
  return SAME_ORIGIN_PATH.test(value);
}

/** DB JSON 을 카드 모양으로 — 모양이 어긋난 행은 카드 없이(null) 내보낸다(본문 대체 문구는 그대로 보인다). `v` 가 없는 옛 행도 읽는다. */
export function parseShareCard(value: Prisma.JsonValue | null): StoredShareCard | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const card = value as Record<string, unknown>;
  if (card.v !== undefined && card.v !== 2) return null;
  const text = (key: string) => (typeof card[key] === 'string' ? (card[key] as string) : null);
  const kind = text('kind');
  const targetId = text('targetId');
  const title = text('title');
  const route = text('route');
  const imageUrl = text('imageUrl');
  if (!kind || !(CHAT_SHARE_KINDS as readonly string[]).includes(kind) || !targetId || !title || !route || !isSameOriginPath(route)) return null;
  if (imageUrl !== null && internalImageUrl(imageUrl) === null) return null;
  const extra = parsePlayerCardExtra(card.extra);
  if (extra === null) return null;
  return {
    v: 2,
    kind: kind as ChatShareKind,
    targetId,
    route,
    title,
    startAt: text('startAt'),
    place: text('place'),
    sub: text('sub'),
    sportCode: text('sportCode'),
    imageUrl,
    avatar: card.avatar === true,
    source: card.source === 'link' ? 'link' : 'pick',
    ...(extra === undefined ? {} : { extra }),
  };
}

/** 없으면 `undefined`, 모양이 어긋나면 `null`(카드 전체를 읽지 않는다). */
function parsePlayerCardExtra(value: unknown): StoredPlayerCardExtra | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { overall, appearances, tier } = value as Record<string, unknown>;
  const overallOk = overall === null || (typeof overall === 'number' && Number.isFinite(overall));
  const tierOk = tier === null || typeof tier === 'string';
  if (!overallOk || !tierOk || typeof appearances !== 'number' || !Number.isInteger(appearances) || appearances < 0) return null;
  return { overall: overall as number | null, appearances, tier: tier as string | null };
}

/** 대상 이미지는 우리 업로드(`/uploads/` 아래 안전한 경로)만 카드에 싣는다 — 외부 주소·브라우저가 다른 호스트로 읽는 경로를 끌어오지 않는다. */
export function internalImageUrl(url: string | null | undefined): string | null {
  return url && isSafeImageUrl(url, { localUploadsOnly: true }) ? url : null;
}

/**
 * 팀 매치 일정 카드가 여는 경기 화면. `/team-matches/:id` 는 대회 경기를 404 로 낸다.
 * 리그 대진은 `tournamentId` 도 리그 id 로 채워져 있어 `leagueId` 를 먼저 본다.
 */
export function teamMatchShareRoute(match: { id: string; leagueId: string | null; tournamentId: string | null }): string {
  if (match.leagueId !== null) return `/league-matches/${match.leagueId}/fixtures/${match.id}`;
  if (match.tournamentId !== null) return `/tournaments/${match.tournamentId}/matches/${match.id}`;
  return `/team-matches/${match.id}`;
}

/**
 * 보낸 직후(소켓·POST 응답)의 방 기준 카드. 받는 사람마다 다른 값(`viewer`)과 읽을 때 덧입히는 상태(`live`)가 없다 —
 * 클라이언트는 `live === null` 이면 메시지 목록을 다시 받아 덧입힌 카드로 바꾼다. 보낼 때 그 방의 청중 검사를 마쳤으므로 가리지 않는다.
 */
export function snapshotShareCardView(card: StoredShareCard): ChatShareCardView {
  return {
    kind: card.kind,
    targetId: card.targetId,
    title: maskContactNumbers(card.title),
    startAt: card.startAt,
    place: card.place === null ? null : maskContactNumbers(card.place),
    sub: card.sub === null ? null : maskContactNumbers(card.sub),
    route: card.route,
    source: card.source,
    sport: card.sportCode === null ? null : { code: card.sportCode },
    image: card.imageUrl === null ? null : { url: card.imageUrl, shape: card.avatar ? 'avatar' : 'wide' },
    live: null,
    viewer: null,
    rsvp: null,
  };
}
