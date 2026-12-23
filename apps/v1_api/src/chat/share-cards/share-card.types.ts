/** What the + panel can send. The other kinds only come from a pasted Teameet address (`resolveLink`). */
export const CHAT_SHARE_PICKABLE_KINDS = ['team_schedule', 'match', 'team_match', 'team'] as const;
export type ChatSharePickableKind = (typeof CHAT_SHARE_PICKABLE_KINDS)[number];

/** Every kind a stored share card can have. */
export const CHAT_SHARE_KINDS = [...CHAT_SHARE_PICKABLE_KINDS, 'team_invite', 'tournament', 'fixture', 'player_card'] as const;
export type ChatShareKind = (typeof CHAT_SHARE_KINDS)[number];

export type ChatShareSource = 'pick' | 'link';

/** A player card's numbers at the time of sharing. They are a snapshot: the card says so, and they never change afterwards. */
export type StoredPlayerCardExtra = { overall: number | null; appearances: number; tier: string | null };

/**
 * 공유 카드 스냅숏 v2(`V1ChatMessage.shareCard` JSONB). 보낼 때의 값만 담고 상태는 담지 않는다 — 상태·인원·마감은
 * 읽을 때 `ShareCardOverlay` 가 덧입힌다. `v` 가 없는 옛 행은 `parseShareCard` 가 이 모양으로 끌어올린다.
 */
export type StoredShareCard = {
  v: 2;
  kind: ChatShareKind;
  targetId: string;
  route: string;
  title: string;
  startAt: string | null;
  place: string | null;
  /** 팀 이름 같은 보조 한 줄. */
  sub: string | null;
  /** `V1Sport.code` — 글리프·색. */
  sportCode: string | null;
  /** 대상 고유 이미지(같은 출처 `/uploads/` 아래의 안전한 경로만). */
  imageUrl: string | null;
  /** true 면 정사각 로고라 2:1 대신 아바타형 머리로 그린다. */
  avatar: boolean;
  source: ChatShareSource;
  /** `player_card` only; absent on every other kind. */
  extra?: StoredPlayerCardExtra;
};

export type ChatShareLiveState =
  | 'open' | 'closing_soon' | 'closed' | 'matched' | 'live' | 'ended' | 'scheduled'
  | 'cancelled' | 'expired' | 'revoked' | 'dissolved' | 'unavailable';

/** 한 줄로 접어 그리는 상태. 마감도 접는다(2026-12-20 결정). */
export const COLLAPSED_SHARE_STATES: ReadonlySet<ChatShareLiveState> = new Set(['closed', 'expired', 'cancelled', 'revoked', 'unavailable']);

export type ChatShareCardLive = {
  state: ChatShareLiveState;
  collapsed: boolean;
  /** match 는 참가 인원, team 은 팀원 수(`total` 은 목표 인원이 있을 때만). */
  capacity: { filled: number; total: number | null } | null;
  /** 모집·접수·응답 마감. */
  deadlineAt: string | null;
  /** Official result of a competition fixture only; null when the fixture's public policy hides scores. */
  score: { home: number; away: number } | null;
  recruitment: { positions: string[]; ageGroups: string[]; gender: string | null; message: string | null; endsAt: string } | null;
  guest: { state: 'OPEN' | 'CLOSED' | 'FILLED'; slots: number; closesAt: string } | null;
  /** `player_card` (numbers as of sharing, `expiresAt` null) and `team_invite` (only `expiresAt` set); null elsewhere. */
  extra: { overall: number | null; appearances: number; tier: string | null; expiresAt: string | null } | null;
};

/** `V1AttendanceStatus` 와 같은 값. `WAITLISTED` 는 서버가 정원에 따라 정하며 클라이언트가 보낼 수 없다. */
export type ChatShareRsvpStatus = 'GOING' | 'MAYBE' | 'NOT_GOING' | 'WAITLISTED';

/**
 * 팀 방의 일정 카드에서 읽는 사람이 바로 응답할 수 있게 하는 값. 응답 자체는 `PUT /teams/:teamId/schedules/:scheduleId/attendance/me` 가 받고,
 * `response.version` 이 그 요청의 `expectedVersion` 이다(응답이 없으면 0).
 */
export type ChatShareRsvp = {
  teamId: string;
  /** 일정이 아직 예정이고 응답 마감 전이면 true. 닫혔으면 카드는 내 응답만 보여 준다. */
  open: boolean;
  response: { status: ChatShareRsvpStatus; version: number; waitlistPosition: number | null } | null;
};

export type ChatShareViewerCode = 'host' | 'participant' | 'requested' | 'approved' | 'rejected' | 'team_member' | 'team_operator';

/**
 * 응답 모양(`GET .../messages` 항목·`POST .../messages` 응답·`chat:message` 소켓 페이로드).
 * 앞 일곱 칸은 옛 웹 번들이 읽는 이름·뜻 그대로다.
 */
export type ChatShareCardView = {
  kind: ChatShareKind;
  targetId: string;
  title: string;
  startAt: string | null;
  place: string | null;
  sub: string | null;
  /** 늘 같은 출처 경로 문자열이다 — 웹이 링크로 바로 쓴다. 볼 수 없는 카드는 대상이 아니라 종류별 목록(`/matches`·`/team-matches`·`/teams`). */
  route: string;
  source: ChatShareSource;
  sport: { code: string } | null;
  image: { url: string; shape: 'wide' | 'avatar' } | null;
  /** 소켓·POST 응답의 방 기준 스냅숏에서만 null — 이 값이 null 이면 목록을 다시 받아 덧입힌 카드로 바꾼다. */
  live: ChatShareCardLive | null;
  viewer: { code: ChatShareViewerCode } | null;
  /** 팀 방에서 그 팀의 일정 카드를 읽는 활성 팀원에게만 채운다. 그 밖(다른 방·팀원이 아님·`lite`·방 기준 스냅숏)은 null. */
  rsvp: ChatShareRsvp | null;
};
