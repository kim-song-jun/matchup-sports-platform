import type { V1AdminBracketFixtureGame, V1AdminBracketSlot, V1PlaceSnapshotPayload, V1PlaceView, V1TournamentGenderCategory, V1TournamentStatus, V1VenueSnapshotPayload } from './api';

/** 리그 저장 상태 — 대회와 같은 값에 보류(on_hold)를 더한다. 초안·접수 중·마감이 따로 보인다(2026-10-27). */
export type V1LeagueLifecycleStatus = V1TournamentStatus | 'on_hold';

/** 어드민 리그 목록의 상태 칩 키 — 표의 상태 알약과 같은 단위(취소로 남은 행은 completed 로 묶인다). */
export type V1AdminLeagueStatusFilter = 'draft' | 'open' | 'closed' | 'in_progress' | 'completed' | 'on_hold';

/** GET /admin/league-matches 응답. `summary` 는 검색어·공개 여부 조건만 적용하고 상태 선택은 뺀 칩 숫자다. */
export interface V1AdminLeagueListResponse {
  items: V1AdminLeagueListItem[];
  summary: { total: number; byStatus: Record<V1AdminLeagueStatusFilter, number> };
}

export interface V1AdminLeagueListItem {
  leagueId: string;
  title: string;
  isPublic: boolean;
  state: 'draft' | 'active' | 'completed' | 'on_hold';
  /** 저장된 리그 상태. 화면 이름은 `leagueLifecycleLabel`(초안·접수 중·마감·시즌 진행 중·종료·보류). */
  lifecycleStatus: V1LeagueLifecycleStatus;
  registrationOpen?: boolean;
  teamCount: number;
  fixtureCount: number;
  startsOn: string;
  endsOn: string;
  /** 소속 리그 체계 — 단발(독립) 리그는 셋 다 null (리그 허브 B안, 2026-08-25). */
  seriesId: string | null;
  seriesTitle: string | null;
  /** "1부"류 표기. tier 가 null 인 독립 리그에 "1부"가 붙지 않도록 서버가 null 로 내린다. */
  tierLabel: string | null;
  seasonNo: number | null;
}

/**
 * R5 공개 리그 목록 항목 — GET /league-matches. 어드민 목록(V1AdminLeagueListItem)과
 * 달리 fixtureCount는 담지 않는다(공개 화면은 "몇 경기가 남았는지"보다 "어떤 종목·지역·
 * 몇 팀"이 발견 단계에 더 중요한 정보라 API 계약을 분리했다). sport에 code를 포함해
 * getSportAccent(code)/SportGlyph로 대회 카드(V1TournamentListItem.sport)와 같은
 * 시각 언어를 쓸 수 있게 한다.
 */
export interface V1PublicLeagueListItem {
  leagueId: string;
  title: string;
  state: 'draft' | 'active' | 'completed' | 'on_hold';
  startsOn: string;
  endsOn: string;
  sport: { sportId: string; code: string; name: string };
  region: { regionId: string; name: string };
  /**
   * 리그 체계(시리즈)에 속한 리그만 값이 있다. 단발 리그는 전부 null — 티어가 "1부"인 게
   * 아니라 티어 개념 자체가 없다. 목록에도 필요하다: 이 화면은 "자기 수준의 리그를 고르는"
   * 곳이라 상세에 들어가야만 몇 부인지 알 수 있으면 고를 수가 없다(Task 153 시나리오 3).
   * 서버가 항상 키를 내려주므로 optional 이 아니다.
   */
  seriesId: string | null;
  tier: number | null;
  tierLabel: string | null;
  seasonNo: number | null;
  seriesTitle: string | null;
  teamCount: number;
}

/**
 * "내 리그" 목록의 내 팀 순위 요약. draft 리그(대진 없음)거나 이 팀이 아직 순위표에
 * 없으면(이론상 없어야 하지만 방어적으로) null. `V1LeagueStandingRow`의 부분집합이다 --
 * 목록 화면은 순위표 전체가 아니라 "몇 등·승점"만 필요하다.
 */
export interface V1MyLeagueStandingSummary {
  position: number;
  points: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalDifference: number;
}

/**
 * "내 리그" 목록의 다음 예정 경기. completed 리그(남은 대진 없음)거나 draft 리그면 null.
 * opponentTeamId 가 null 이면 상대팀이 아직 확정되지 않은 대진(신청 대기 등)이다.
 */
export interface V1MyLeagueNextFixture {
  teamMatchId: string;
  startAt: string;
  opponentTeamId: string | null;
  opponentTeamName: string | null;
}

/**
 * R4: 내 리그 (GET /league-matches/me). 목록 아이템에 "내 팀이 어느 팀인지"를 얹는다 --
 * 한 리그에 내 팀이 둘 이상일 수 있어(같은 사용자가 두 팀 소속) 배열이다.
 * 참가 테이블 기준이라 **대진이 아직 없는 draft 리그도 들어온다.**
 *
 * 감사 보통 항목(Task 153 Wave 2) — 팀장이 가장 궁금한 "우리 팀 몇 등?" / "다음 경기
 * 언제?"를 목록에서 바로 보여준다. standing/nextFixture 는 draft 리그에서 둘 다 null,
 * completed 리그에서는 standing만(최종 순위) 채워지고 nextFixture는 null이다.
 */
export interface V1MyLeagueListItem extends V1PublicLeagueListItem {
  myTeams: Array<{
    teamId: string;
    name: string;
    standing: V1MyLeagueStandingSummary | null;
    nextFixture: V1MyLeagueNextFixture | null;
  }>;
}

export interface V1MyLeagueListResponse {
  items: V1MyLeagueListItem[];
}

export interface V1PublicLeagueListResponse {
  items: V1PublicLeagueListItem[];
  pageInfo: { nextCursor: string | null; hasNext: boolean };
}

// type 별칭 -- tournaments 목록 필터(TournamentListFilters, hooks/use-v1-api.ts)와
// 같은 이유로 interface가 아니라 type을 쓴다: v1Get(path, query?: Record<string, ...>)에
// 캐스트 없이 바로 넘기는 관례를 그대로 따른다.
export type V1LeagueMatchesFilters = {
  /** 이 팀이 참가한 리그만. 대진이 없는 draft 리그도 걸린다. */
  teamId?: string;
  sportId?: string;
  regionId?: string;
  state?: 'draft' | 'active' | 'completed' | 'on_hold';
  /** 리그 이름·소속 체계 이름 부분 일치(대소문자 무시). */
  query?: string;
  cursor?: string;
  limit?: number;
};

export interface V1LeagueFixture {
  fieldId?: string | null;
  teamMatchId: string;
  title: string;
  homeTeamId: string | null;
  awayTeamId: string | null;
  /** 팀이 배정됐는지 — 공개 응답이 접수 전·접수 중 리그의 팀 id 를 비워도 참이다. */
  homeAssigned?: boolean;
  awayAssigned?: boolean;
  startAt: string | null;
  placeName: string;
  /** 어드민 상세(V1AdminLeagueDetail)에서만 채워진다 — 공개 상세(V1PublicLeagueDetail)는 미포함. */
  placeAddress?: string | null;
  place?: V1PlaceView | null;
  status: string;
  /**
   * 결과 진행 단계 — 어드민 상세에서만 채워진다. 팀매치 `status`(matched/cancelled)와는
   * **다른 축**이다: status 는 "대진이 성사됐는가", 이 값은 "결과가 어디까지 왔는가"다.
   * 그래서 어드민 표에서 두 값을 각각의 열로 보여준다(2026-08-24 D6 확정).
   */
  resultStage?: 'not_entered' | 'draft' | 'awaiting_approval' | 'change_requested' | 'official' | 'voided';
  /**
   * 경기(Game)의 진행 상태. 결과 단계와 **다른 축**이다: 결과 단계는 진행 중과 시작 전을 둘 다
   * `not_entered` 로 말하므로, "지금 뛰는 경기"는 이 값으로만 안다. 공개 상세에도 실린다(W4-V13) —
   * 경기 상세가 404 인 비공개 정책이면 null. optional 은 API 가 먼저 배포되지 않은 창의 구버전 응답용이다.
   */
  gameState?: 'SCHEDULED' | 'LIVE' | 'PAUSED' | 'ENDED' | 'CANCELLED' | null;
  /**
   * 경기 결과 점수 — 공식 결과가 확정된 대진에만 채워진다. 미확정이면 null 이고,
   * 0:0 으로 오인되지 않게 서버가 명시적으로 구분해 내려준다. 소비 측은 값이 없으면
   * 스코어 대신 상태 기반 문구("예정"/"결과 대기")로 대체한다.
   */
  homeScore?: number | null;
  awayScore?: number | null;
  /**
   * 몰수패로 확정된 결과인지. 몰수는 스코어만 보면 실제 3:0 승리와 구분되지 않아서
   * 서버가 boolean 으로 알려준다(어드민이 쓴 몰수 사유 원문은 공개하지 않는다).
   * 공개 상세·어드민 상세 둘 다 채워진다(감사 L-E finding 4 수정 — 어드민 정정
   * 모달이 "현재 몰수로 확정돼 있어요"를 보여주려면 어드민 쪽에도 필요했다).
   */
  isForfeit?: boolean;
  /**
   * 점수가 **정책상 가려진** 대진(D-06 `status_only`/`hidden`). `homeScore === null` 만으로는
   * "아직 결과가 없다" 와 구분되지 않아 화면이 '결과 대기' 라고 적게 된다 — 결과는 확정돼
   * 있고 공개만 안 될 뿐이다. 공개 상세와 일정 목록 양쪽에서 채워지며, **확정된 결과가
   * 있을 때만** `true` 다(결과가 없는 대진은 가린 것이 아니라 아직 없는 것이다).
   */
  scoreHidden?: boolean;
  /**
   * 확정 결과가 무효화됐는지 — 공개 상세·일정 목록에서 채워진다. 무효 경기는 점수가 null 이라
   * 이 값이 없으면 끝난 경기가 '결과 대기'로 읽힌다. 어드민은 `resultStage === 'voided'` 로 안다.
   */
  resultVoided?: boolean;
  /**
   * 이 경기 사이드가 연결된 자리(slot). 어드민 상세에서만 채워지고, 자리 없이 만든 기존 경기는 null/없음이다.
   * 자리가 있는데 팀 id 가 null 이면 "자리만 있고 팀은 아직 안 정해진" 경기다.
   */
  homeSlotId?: string | null;
  awaySlotId?: string | null;
  /** 경기(Game) 요약 — 어드민 상세에서만 채워진다. 칸의 상태 칩과 결과 패널이 쓴다. */
  game?: V1AdminBracketFixtureGame | null;
}

/** 이어진 지난·다음 시즌 한 건(독립 리그 → 독립 리그, 2026-11-03). */
export interface V1LeagueSeasonLink {
  leagueId: string;
  title: string;
}

/** 이 리그의 다음 시즌으로 이을 수 있는 리그 한 건(GET .../next-season/candidates, 2026-11-19). */
export interface V1NextSeasonCandidate {
  leagueId: string;
  title: string;
  state: 'draft' | 'active' | 'completed' | 'on_hold';
  startsOn: string | null;
  endsOn: string | null;
  /** 이미 참가 확정된 팀 수 — 이어도 이 팀과 명단은 바뀌지 않는다. */
  confirmedCount: number;
}

export interface V1NextSeasonCandidates {
  leagueId: string;
  /** 후보가 100개를 넘어 최근 100개만 담겼다. */
  hasMore: boolean;
  candidates: V1NextSeasonCandidate[];
}

/** POST .../next-season/link — 지난 리그 id 가 `leagueId` 다. */
export interface V1LinkNextSeasonResult {
  leagueId: string;
  previousTitle: string;
  nextSeason: V1LeagueSeasonLink;
}

/** DELETE .../next-season/link */
export interface V1UnlinkNextSeasonResult {
  leagueId: string;
  unlinkedLeagueId: string;
}

export interface V1AdminLeagueDetail {
  /** 독립 리그는 null. 이전 API 응답에는 없을 수 있어 전환 메뉴는 명시적인 null만 허용한다. */
  seriesId?: string | null;
  /** 이 리그가 이어 가는 지난 시즌. optional 은 API 가 먼저 배포되지 않은 창의 구버전 응답용이다. */
  previousSeason?: V1LeagueSeasonLink | null;
  /** 이 리그를 이어 가는 다음 시즌. */
  nextSeason?: V1LeagueSeasonLink | null;
  /** 리그 체계로 전환한 리그인지 — 다음 시즌 잇기와 둘 중 하나만 한다. */
  convertedToSeries?: boolean;
  leagueId: string;
  title: string;
  /** 저장된 리그 상태. `state` 가 합쳐 보이는 draft/open/closed를 구분한다. */
  lifecycleStatus?: V1LeagueLifecycleStatus;
  state: 'draft' | 'active' | 'completed' | 'on_hold';
  /** 공개 리그 목록·상세에 노출되는지 여부. 관리자 상세는 항상 값을 내려준다. */
  isPublic: boolean;
  /**
   * 그룹 B 감사 결함 1 — 참가팀 추가 화면이 "이 리그 종목과 같은 팀만" 검색을 좁히는 데
   * 쓴다. public 조회(V1PublicLeagueDetail)는 `sport: { sportId, code, name }` 중첩
   * 객체로 이미 같은 정보를 들고 있어서(league-match-public.service.ts) 이 평평한
   * 필드는 어드민 응답에만 있다 — optional.
   */
  sportId?: string;
  teamIds: string[];
  /**
   * 참가 팀들이 과거에 실제로 썼던 장소(최신순, distinct, 최대 5개) — 대진 일괄
   * 생성 폼의 "기본 장소" 추천 칩에 쓴다. 대진이 이미 있으면 서버가 빈 배열을 준다.
   * public 조회(V1PublicLeagueDetail)에는 없어서 optional.
   */
  recentVenues?: V1PlaceView[];
  /**
   * 리그 시작일(ISO). **대진 일정 폼이 요일을 날짜 목록으로 전개하는 기준일이다** —
   * 서버는 요일을 모르고 `schedule.dates` 를 받으므로(Task 164 BE-2) 화면이 직접 펼친다.
   * 공개 상세가 이미 같은 값을 갖고 있었고, 이제 어드민 상세도 내려준다.
   */
  startsOn: string;
  /** 보류 해제가 돌아갈 상태 — 보류 중일 때만 값이 있다. */
  heldFromState?: 'draft' | 'active' | 'completed' | null;
  /** 팀 명단 인원. maxPlayers 가 null 이면 제한 없음. */
  minPlayers?: number;
  maxPlayers?: number | null;
  /** 참가팀 정원. null이면 무제한이며 선수 정원·대진 템플릿과 독립이다. */
  maxTeams: number | null;
  /** 모든 유입 경로의 확정 팀 수(seed·승계 포함). */
  confirmedCount: number;
  /** 모든 유입 경로의 awaiting_payment·payment_checking·paid 팀 수. */
  pendingPaymentCount: number;
  /** 리그를 만들 때 정한 총 경기 수(계획). 대진 생성 폼의 기본값. */
  plannedFixtureCount?: number | null;
  /**
   * 참가 신청 마감. **`null` 은 "안 받음" 이다** — 정본 §6 이 "마감을 안 정하면 그 리그는
   * 신청을 받지 않는다" 로 확정했다(2026-09-04). 받는지 여부는 `registrationOpen` 이 답한다.
   */
  registrationDeadlineAt: string | null;
  /**
   * 지금 참가 신청을 받는가. **서버가 판정해서 결과만 내려준다** — 등록 서비스가 실제로
   * 던지는 조건(`status === 'open'` + 마감 미도과)과 같은 규칙이다. 화면이 복제하면
   * "버튼은 보이는데 누르면 409" 로 갈린다. 공개 상세도 같은 함수를 쓴다.
   */
  registrationOpen: boolean;
  /** 대표 이미지의 종목 그래픽 폴백(`CompetitionThumbnail`)에 쓴다. */
  sportCode: string;
  coverImageUrl: string | null;
  listImageUrl?: string | null;
  /** 리그 기본 장소(새 경기가 상속한다). 경기 상세의 "이 경기만 장소가 달라요" 판정 기준이다. */
  defaultPlace?: V1PlaceView | null;
  entryFee: number;
  /** 참가비를 운영자가 확정한 시각. `null` = 미설정(0원 '무료 확정'과 다르다). */
  entryFeeConfiguredAt: string | null;
  /** 입금 계좌 — 어드민 응답에만 있다(공개 응답·타입에는 없다). */
  bankName: string | null;
  bankAccount: string | null;
  bankHolder: string | null;
  /** 팀이 직접 낸 활성 신청 수. 사유 필수 판정은 서버가 하고 이 값은 화면 힌트다. */
  activeRegistrationCount: number;
  /** 같은 모집단(팀이 직접 낸 신청) 중 확정 수 — 운영자 시드 팀은 넣지 않는다. */
  confirmedRegistrationCount: number;
  yellowAccumulationLimit?: number | null;
  redCardSuspensionMatches?: number | null;
  /** 팀 파울 경고 기준(개). null = 기본값(5개). 구버전 응답에는 없다. */
  teamFoulThreshold?: number | null;
  /** 진행 중인 경기의 팀 파울을 관전 화면에 보여줄지. 구버전 응답에는 없다(없으면 켜짐으로 본다). */
  showTeamFouls?: boolean;
  /**
   * 대진 자리(slot) 목록 — 어드민 상세 전용. optional 은 API 가 먼저 배포되지 않은 창의 구버전 응답용이다.
   * 자리를 쓰지 않는 기존 리그는 빈 배열로 온다.
   */
  slots?: V1AdminBracketSlot[];
  fixtures: V1LeagueFixture[];
}

/** PATCH /admin/league-matches/:leagueId/visibility 응답 */
export interface V1UpdateLeagueVisibilityResult {
  leagueId: string;
  isPublic: boolean;
}

/**
 * 이슈 1(감사 보통) — 같은 시리즈의 다른 시즌·티어 리그. 상세 화면의 탐색 링크에 쓴다.
 * tier·seasonNo 는 시리즈에 속한 리그라면(V1League 모델 불변식 — 셋은 항상 함께
 * 채워지거나 함께 null) 항상 값이 있어 non-null 이다.
 */
export interface V1LeagueSeriesSibling {
  leagueId: string;
  tier: number;
  tierLabel: string;
  seasonNo: number;
  state: 'draft' | 'active' | 'completed' | 'on_hold';
}

/** 어드민 전용 필드 — 공개 타입으로 새면 안 된다(계좌·신청 수·확정 시각). */
type V1AdminOnlyLeagueFields =
  | 'isPublic'
  | 'bankName'
  | 'bankAccount'
  | 'bankHolder'
  | 'entryFeeConfiguredAt'
  | 'activeRegistrationCount'
  | 'confirmedRegistrationCount'
  | 'slots';

export interface V1PublicLeagueDetail extends Omit<V1AdminLeagueDetail, V1AdminOnlyLeagueFields> {
  rulesText?: string | null;
  /** 참가비를 운영자가 확정했는가. `false` 면 참가비를 '무료'로 말하지 않는다. */
  entryFeeConfigured: boolean;
  // startsOn 은 V1AdminLeagueDetail 로 올라갔다(대진 폼이 기준일로 쓴다) — 여기서 다시
  // 선언하면 두 곳이 갈릴 수 있어 상속만 받는다.
  endsOn: string;
  /**
   * 리그 체계(시리즈)에 속한 리그만 채워진다. 단발 리그는 넷 다 null 이고,
   * 그때 화면은 티어 뱃지를 아예 띄우지 않는다 — 단발 리그는 "1부"가 아니라
   * 티어 개념 자체가 없기 때문이다. Task 153.
   */
  seriesId?: string | null;
  seriesTitle?: string | null;
  tier?: number | null;
  /** '1부' / '2부' / '3부'. 서버가 만들어 준다. */
  tierLabel?: string | null;
  seasonNo?: number | null;
  /**
   * 이슈 1 — 단발 리그(seriesId === null)는 항상 빈 배열. 서버가 항상 키를 내려주므로
   * optional 이 아니다.
   */
  seriesSiblings: V1LeagueSeriesSibling[];
  /**
   * 같은 티어의 바로 다음 시즌 — 신청이 마감된 리그가 "다음 회차로 신청하기"를 거는 대상.
   * 단발 리그거나 다음 시즌이 아직 없으면 null. optional 은 API 가 먼저 배포되지 않은 창의 구버전 응답용이다.
   */
  nextRound?: V1LeagueNextRound | null;
  /** 독립 리그가 이어 가는 지난 시즌(공개된 리그만). */
  previousRound?: V1LeagueSeasonLink | null;
  /** 리그 체계로 전환한 독립 리그의 첫 시즌 티어들(1부부터)과 편성 팀. 전환하지 않았으면 빈 배열. */
  nextSeasonTiers?: V1LeagueNextSeasonTier[];
}

export interface V1LeagueNextSeasonTier {
  leagueId: string;
  title: string;
  tier: number | null;
  teamIds: string[];
}

export interface V1LeagueNextRound {
  leagueId: string;
  title: string;
  /** 리그 체계의 다음 시즌 번호. 어드민이 이어 둔 독립 리그의 다음 시즌은 번호가 없다(null). */
  seasonNo: number | null;
  startsOn: string;
  endsOn: string;
  registrationOpen: boolean;
  registrationDeadlineAt: string | null;
  /** 다음 시즌에 참가 확정된 팀. 배포 전 응답에는 없을 수 있다. */
  teamIds?: string[];
}

export interface V1CloseLeagueRegistrationPayload {
  reason?: string;
}

export interface V1CloseLeagueRegistrationResult {
  leagueId: string;
  /** 처리 뒤 저장 상태. 접수 중이었다면 `closed`, 아니면 그대로(alreadyProcessed). */
  lifecycleStatus: V1LeagueLifecycleStatus;
  registrationOpen: false;
  registrationDeadlineAt: string | null;
  alreadyProcessed: boolean;
}

export interface V1UpdateLeagueEntryFeePayload {
  entryFee: number;
  bankName?: string;
  bankAccount?: string;
  bankHolder?: string;
  reason?: string;
}

export interface V1UpdateLeagueEntryFeeResult {
  leagueId: string;
  entryFee: number;
  entryFeeConfiguredAt: string;
  bankName: string | null;
  bankAccount: string | null;
  bankHolder: string | null;
  alreadyProcessed: boolean;
}

export interface V1UpdateLeagueCoverImagePayload {
  /** 생략은 유지, `null`은 해당 이미지만 제거. 최소 하나의 키를 전달한다. */
  coverImageUrl?: string | null;
  listImageUrl?: string | null;
}

export interface V1UpdateLeagueCoverImageResult {
  leagueId: string;
  coverImageUrl: string | null;
  listImageUrl?: string | null;
  alreadyProcessed: boolean;
}

/** `null` venue = 기본 장소 지우기. 이미 만든 경기는 바뀌지 않는다. */
export interface V1UpdateLeagueVenuePayload extends V1VenueSnapshotPayload {
  venue: string | null;
}

export interface V1UpdateLeagueVenueResult {
  leagueId: string;
  defaultPlace: V1PlaceView | null;
}

export interface V1CreateLeaguePayload {
  title: string;
  sportId: string;
  regionId: string;
  startsOn: string;
  endsOn: string;
  teamIds: string[];
  minPlayers?: number;
  /** null = 팀 명단 인원 제한 없음. */
  maxPlayers?: number | null;
  /** null·생략 = 참가팀 정원 무제한. */
  maxTeams?: number | null;
  plannedFixtureCount?: number;
  /** 생략·null = 마감 없이 '접수 마감하기'까지 받는다. */
  registrationDeadlineAt?: string | null;
  /** 보내면 참가비를 확정한 것으로 본다(0원 = 무료 확정). 0원 초과면 계좌 세 칸이 필수다. */
  entryFee?: number;
  bankName?: string;
  bankAccount?: string;
  bankHolder?: string;
  /** 대회와 같은 성별 카테고리. 화면은 필수로 고르게 하고, 서버는 생략을 허용한다. */
  genderCategory?: V1TournamentGenderCategory;
  /** 팀 파울 경고 기준(개). 생략·null = 기본값(5개). */
  teamFoulThreshold?: number | null;
  /** 진행 중인 경기의 팀 파울을 관전 화면에 보여줄지. 생략 = 켜짐. */
  showTeamFouls?: boolean;
  /** 이어 갈 지난 시즌(다음 시즌 만들기). */
  previousLeagueId?: string;
  /** 생략하면 종목 기본값. */
  lineupMaxPlayers?: number;
  substitutionMode?: 'limited' | 'rolling';
  maxSubstitutions?: number;
}

export type V1LeagueStateValue = 'draft' | 'active' | 'completed' | 'on_hold';

/** POST /admin/league-matches/:leagueId/state — 목표 상태 하나. 보류는 사유가 필요하다. */
export interface V1ChangeLeagueStatePayload {
  state: V1LeagueStateValue;
  reason?: string;
}

export interface V1ChangeLeagueStateResult {
  leagueId: string;
  state: V1LeagueStateValue;
  alreadyProcessed: boolean;
}

export interface V1CreateLeagueResult {
  leagueId: string;
  title: string;
  state: 'draft' | 'active' | 'completed' | 'on_hold';
}

/**
 * 서버 `LeagueFixtureScheduleDto` 와 동일 계약. **요일이 아니라 날짜 목록이다** —
 * 서버는 요일을 모르고(Task 164 BE-2), 요일로 고르고 싶으면 화면이
 * `lib/league-fixture-dates.ts` 로 전개해 보낸다.
 *
 * 예전엔 이 타입이 `{ dayOfWeek, time }` 이었다. 서버 DTO 만 바뀌고 이 타입이 남아
 * **tsc 가 통과하는 채로 대진 생성이 400 으로 전면 불능**이었다(2026-09-04 alpha 실측).
 */
export interface V1LeagueFixtureScheduleTemplate {
  /** `'YYYY-MM-DD'` (KST 달력 날짜). 오름차순·중복 없음 — 서버도 다시 정리한다. */
  dates: string[];
  /** 'HH:mm', KST 기준 24시간제 시각. 모든 날짜에 같은 시각을 쓴다. */
  time: string;
}

/** "한 구장 순차 진행" 설정 — 서버 LeagueFixtureTimingDto와 동일 계약. */
export interface V1LeagueFixtureTimingPayload {
  /** 경기당 소요 시간(분), 5~240. 생략하면 서버가 경기 설정의 정규 시간(전·후반 합계, 단판이면 그 길이)을 쓴다. */
  gameDurationMinutes?: number;
  /** 경기 간 휴식(분), 0~120. 생략 시 서버 기본 0. */
  breakMinutes?: number;
  /** 하루 경기 수(전 팀 합계), 1~50. 생략하면 하루에 한 라운드. */
  gamesPerDay?: number;
}

export interface V1GenerateLeagueFixturesPayload extends V1PlaceSnapshotPayload {
  /** 만들 라운드 수, 1~104(이름은 하루 한 라운드 시절의 '주차 수'). 경기 날짜 수는 `timing.gamesPerDay` 가 정한다. */
  weeksCount: number;
  /** 옛 화면 호환 — 주면 서버가 라운드를 이 수까지 자른다. 지금 화면은 보내지 않는다. */
  roundsCount?: number;
  /** 총 경기 수. 주면 서버가 라운드로빈 순서대로 만든 뒤 이 수에서 자른다. */
  fixtureCount?: number;
  /** 지정하지 않으면 시작일 그대로(자정) 매주 반복하는 기존 동작을 유지한다. */
  schedule?: V1LeagueFixtureScheduleTemplate;
  /** 지정하지 않으면 서버 기본값('장소 미정')을 사용한다. */
  placeName?: string;
  placeAddress?: string;
  /** 지정하지 않으면 기존 동작(같은 주차 전 경기 동일 시각·endAt 없음)을 유지한다. */
  timing?: V1LeagueFixtureTimingPayload;
}

/** 그룹 B 감사 결함 2 — 서버가 명시적으로 알려주는 대진 생성 부수효과 경고. 지금은
 * ODD_TEAM_COUNT_BYE(홀수 팀 bye) 하나뿐이지만, tournaments 쪽 SCHEDULE_NOT_SET처럼
 * 서버가 추가하면 화면이 코드를 모른 채로도 message만 그대로 보여줄 수 있게 배열로 둔다. */
export interface V1LeagueFixtureWarning {
  code: string;
  message: string;
}

export interface V1GenerateLeagueFixturesResult {
  leagueId: string;
  createdCount: number;
  teamMatchIds: string[];
  warnings: V1LeagueFixtureWarning[];
}

// 그룹 B 감사 결함 3 — POST /admin/league-matches/:leagueId/fixtures/preview. DB를 바꾸지
// 않는 dry-run. GenerateLeagueFixturesDto와 완전히 같은 body를 받는다(생성·재생성 둘 다
// 이 미리보기를 공유한다).
export interface V1PreviewLeagueFixture {
  round: number;
  homeTeamId: string;
  awayTeamId: string;
  startAt: string;
  /** timing 지정 시 라운드 G개가 묶인 매치데이(경기일 순번). 토·일처럼 한 주 안의 날도 따로 센다. 구버전 서버 응답엔 없다. */
  matchday?: number;
  /** 만들어질 대진 제목의 "N주차"와 같은 값 — KST 달력 주(월~일)에서 경기가 있는 주만 센다. 구버전 서버 응답엔 없다. */
  week?: number;
  /** timing 지정 시 그 매치데이 안의 경기 순번. timing 미지정이면 null, 구버전 서버 응답엔 필드 자체가 없다. */
  orderInDay?: number | null;
  /** timing 지정 시 경기 종료 시각. timing 미지정이면 null, 구버전 서버 응답엔 필드 자체가 없다. */
  endAt?: string | null;
}

export interface V1PreviewLeagueFixturesResult {
  leagueId: string;
  rounds: number;
  /** timing 지정 시 경기일(매치데이) 수 — rounds(라운드 수)와 달라진다. 주 수는 `fixtures[].week` 로 센다. 구버전 서버 응답엔 없다. */
  matchdayCount?: number;
  fixtureCount: number;
  placeName: string;
  fixtures: V1PreviewLeagueFixture[];
  warnings: V1LeagueFixtureWarning[];
}

// 그룹 B 감사 결함 1 — 개설 후 참가팀 추가·제거.
export interface V1AddLeagueTeamPayload {
  teamId: string;
}

export interface V1AddLeagueTeamResult {
  leagueId: string;
  teamId: string;
  teamCount: number;
  /** true면 이 리그에 이미 대진이 있다는 뜻 — 새로 추가한 팀은 다음 "대진 재생성" 전까지
   * 대진표에 반영되지 않는다. 화면이 이 값으로 안내 문구를 띄운다. */
  hasExistingFixtures: boolean;
}

export interface V1RemoveLeagueTeamResult {
  leagueId: string;
  teamId: string;
  /** 이 팀이 낀 미확정 대진 중 함께 취소된 수. */
  cancelledFixtureCount: number;
  leagueCompleted: boolean;
}

// R13: 참가팀 조회 — GET /admin/league-matches/:leagueId/teams
export interface V1AdminLeagueTeam {
  teamId: string;
  /** 팀이 그 사이 소프트삭제됐으면 '(삭제된 팀)'. */
  name: string;
  status: string | null;
  memberCount: number;
  logoUrl: string | null;
  /**
   * 자리 배정(PUT /admin/tournament-slots/:slotId/assignment)에 보낼 확정 등록 id.
   * 필수 필드다(색인 공유 계약) — 등록 행을 못 찾는 팀이면 값만 null.
   */
  registrationId: string | null;
}

export interface V1AdminLeagueTeamsResponse {
  leagueId: string;
  teams: V1AdminLeagueTeam[];
}

// R12: 리그 대진 취소 — POST /admin/league-matches/:leagueId/fixtures/:teamMatchId/cancel
export interface V1CancelLeagueFixturePayload {
  reason: string;
}

export interface V1CancelLeagueFixtureResult {
  teamMatchId: string;
  status: 'cancelled';
  cancelledApplications: number;
  /**
   * 이 취소로 리그가 자동 종료(active -> completed)됐는지. 취소는 "남은 대진"을
   * 줄이는 조작이라 마지막 미확정 대진을 취소하면 리그가 그 자리에서 끝난다.
   */
  leagueCompleted: boolean;
  alreadyProcessed: boolean;
}

// R13: 대진 재생성 — POST /admin/league-matches/:leagueId/fixtures/regenerate
export interface V1RegenerateLeagueFixturesPayload extends V1GenerateLeagueFixturesPayload {
  reason: string;
}

export interface V1RegenerateLeagueFixturesResult {
  leagueId: string;
  cancelledCount: number;
  createdCount: number;
  teamMatchIds: string[];
  warnings: V1LeagueFixtureWarning[];
}

export interface V1UpdateLeagueFixturePayload extends V1PlaceSnapshotPayload {
  fieldId?: string | null;
  startsAt?: string;
  placeName?: string;
  placeAddress?: string;
  title?: string;
  /** 리그 참가 확정 팀. 시작 전·결과 없는 경기만, 자리 방식 경기는 자리에서 바꾼다. */
  homeTeamId?: string;
  awayTeamId?: string;
}

/** POST /admin/league-matches/:leagueId/fixtures/:teamMatchId/delete — 취소하고 대진표에서 숨긴다. */
export interface V1DeleteLeagueFixturePayload {
  reason: string;
}

export interface V1DeleteLeagueFixtureResult {
  teamMatchId: string;
  deleted: true;
  /** 이 삭제로 남은 경기가 모두 확정돼 리그가 끝났는가. */
  leagueCompleted: boolean;
}

export interface V1UpdateLeagueFixtureResult {
  teamMatchId: string;
  title?: string;
  homeTeamId?: string | null;
  awayTeamId?: string | null;
  startAt: string | null;
  placeName: string;
  placeAddress: string | null;
  place?: V1PlaceView | null;
}

export interface V1LeagueStandingRow {
  teamId: string;
  teamName: string;
  teamLogoUrl: string | null;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  position: number;
  /**
   * 어드민이 최종 승인한 승강 결과. preview 단계에서는 행이 만들어지지 않으므로
   * 값이 있다는 것은 곧 확정됐다는 뜻이다. 아직 확정 전이면 null (Task 153 시나리오 4).
   */
  promotionKind: 'promoted' | 'relegated' | 'stayed' | 'withdrawn' | null;
  promotionToTier: number | null;
  promotionToTierLabel: string | null;
  /**
   * 감사 H-2 — 시즌 중에도 "지금 순위라면 승격/강안권인가"를 보여주는 예상값.
   * `promotionKind`(확정)와 절대 같은 의미가 아니다 -- 확정 전(promotionDecided=false)에만
   * 값이 있고, 확정되면 이 필드는 다시 전부 null 이 된다(그때부터는 promotionKind가 진실).
   * 시리즈에 속하지 않은 단발 리그는 애초에 항상 null.
   */
  expectedPromotionKind: 'promoted' | 'relegated' | 'stayed' | null;
  expectedPromotionToTier: number | null;
  expectedPromotionToTierLabel: string | null;
}

/** 감사 H-5 — tie-break 기준을 전부 소진하고도 갈리지 않아 팀ID 사전순 폴백으로 순위가 결정된 팀 그룹. */
export interface V1LeagueTieBreakGroup {
  teamIds: string[];
  teamNames: string[];
}

export interface V1LeaguePendingFixture {
  teamMatchId: string;
  homeTeamId: string;
  awayTeamId: string | null;
  startAt: string;
}

/**
 * 그룹 B(시즌 결산·시상) — 종료된 리그의 우승팀 한 항목. 배열 길이가 1보다 크면
 * 공동 우승(동점 우승)이다 -- 승점·득실차·다득점·(적용됐다면)맞대결까지 전부 같아
 * 이 리그의 tieBreakOrder 로는 갈리지 않았다는 뜻(감사 H-5의 tieBreakGroups 재사용).
 */
export interface V1LeagueChampionTeam {
  teamId: string;
  teamName: string;
  teamLogoUrl: string | null;
}

/**
 * 서버 `LeagueTieBreakCriterion`(apps/v1_api/src/league-matches/league-standings.ts)의 사본.
 * `string[]` 으로 두면 라벨 맵에 키가 빠져도 tsc 가 모른다 — 라벨은 전수 Record 를 쓰는
 * `lib/league-tie-break-labels.ts` 한 곳에서만 만든다.
 */
export type V1LeagueTieBreakCriterion =
  | 'points'
  | 'goalDifference'
  | 'goalsFor'
  | 'headToHead'
  | 'fewestGoalsAgainst';

export interface V1LeagueStandingsResponse {
  leagueId: string;
  tier: number | null;
  tierLabel: string | null;
  tieBreakOrder: V1LeagueTieBreakCriterion[];
  standings: V1LeagueStandingRow[];
  pendingFixtures: V1LeaguePendingFixture[];
  /**
   * 그룹 B(시즌 결산·시상 화면 감사) — 종료된 리그의 우승팀. `state !== 'completed'`
   * 인 리그(draft/active)는 "우승"이라는 개념 자체가 성립하지 않아 항상 빈 배열이다.
   * 서버가 항상 키를 내려주므로 optional 이 아니다 -- 화면은 `champions.length === 0`
   * 을 "아직 우승팀 없음"으로 그대로 읽으면 된다(진행 중인지 모집완료인지는 이 응답만으로
   * 구분할 필요가 없다 -- 우승 배지를 안 그리면 그만이다).
   * 새 계산이 아니라 이미 계산해 둔 tieBreakGroups(H-5)에서 1위 팀이 속한 그룹을 그대로
   * 찾아 쓴다 -- 별도의 "공동 우승 판정" 로직을 새로 만들지 않는다.
   */
  champions: V1LeagueChampionTeam[];
  /**
   * 이슈 3 — 취소돼 집계에서 빠진 대진 수. 0이면 화면은 안내를 그리지 않는다.
   * 서버가 항상 내려주므로 optional 이 아니다.
   */
  cancelledFixtureCount: number;
  /**
   * 이 시즌의 승강이 확정됐는지. false 면 순위표에 승강 열을 띄우지 않는다.
   * 서버가 항상 내려주므로 optional 이 아니다.
   */
  promotionDecided: boolean;
  /**
   * 이 시즌·티어에 적용되는 승강 슬롯 수(확정 전에만 값 있음). standings[].expectedPromotionKind
   * 와 짝이다 -- 시리즈에 속하지 않거나(단발 리그) 이미 확정됐으면 null.
   */
  promotionForecast: { promoteSlots: number; relegateSlots: number; skippedByMajorityGuard: boolean } | null;
  /** 감사 H-5 — 대부분의 시즌은 빈 배열이다. */
  tieBreakGroups: V1LeagueTieBreakGroup[];
}

export interface V1LeaguePlayerRecordRow {
  userId: string;
  nickname: string | null;
  goals: number;
  assists: number;
}

export interface V1LeaguePlayerRecordsResponse {
  leagueId: string;
  goals: V1LeaguePlayerRecordRow[];
  assists: V1LeaguePlayerRecordRow[];
  /**
   * 기록은 입력됐지만 **공개 자격**(신원 연동 + 기록 공개 동의)을 못 갖춰 집계에서 빠진
   * 행이 있는가. 둘 중 어느 쪽이 빠졌든 true 라서 이름이 consent 가 아니라 eligibility 다.
   * 빈 상태 문구를 가르는 데 쓴다 — "결과가 쌓이면 나타나요"는 이 경우 거짓 안내가 된다.
   */
  hiddenByEligibility: boolean;
}

// R11(C-6): 몰수패·부전승 결과 입력. 스코어는 서버가 고정 컨벤션(승 1 : 몰수팀 0)으로
// 계산하므로 요청에는 어느 팀이 불참했는지와 사유만 싣는다.
export interface V1RecordLeagueForfeitPayload {
  noShowTeamId: string;
  reason: string;
}

export interface V1RecordLeagueForfeitResult {
  teamMatchId: string;
  leagueId: string;
  noShowTeamId: string;
  winningTeamId: string;
  homeScore: number;
  awayScore: number;
  resultRevisionId: string;
  /** true면 이미 몰수가 확정돼 있어 이번 호출이 아무것도 바꾸지 않았다는 뜻. */
  alreadyProcessed: boolean;
  /**
   * `alreadyProcessed`일 때만 의미가 있다. 요청한 몰수팀이 이미 확정된 몰수팀과
   * 같은지 — false면 "반대 팀으로 정정하려 했지만 반영되지 않았다"는 뜻이라
   * 화면이 성공으로 표시하면 안 된다.
   */
  requestMatchesStored?: boolean;
}

/** 리그 참가 신청 열기 — `POST /admin/league-matches/:leagueId/open-registration` */
/** '접수 시작하기' — 대회처럼 저장 상태를 접수 중(open)으로 바꾼다(2026-10-27). */
export interface V1OpenLeagueRegistrationPayload {
  /** ISO. 이 시각까지 받는다(같은 순간은 아직 열려 있다). 생략하면 지금 마감을 그대로, null 이면 마감 없이 받는다. */
  registrationDeadlineAt?: string | null;
}

export interface V1OpenLeagueRegistrationResult {
  leagueId: string;
  lifecycleStatus: 'open';
  registrationOpen: true;
  registrationDeadlineAt: string | null;
}

/** 수동 대진 한 경기 — `POST /admin/league-matches/:leagueId/fixtures/manual` */
export interface V1CreateManualLeagueFixturePayload extends V1PlaceSnapshotPayload {
  homeTeamId: string;
  awayTeamId: string;
  /** ISO. 서버가 `@IsDateString` 로 받는다. */
  startsAt: string;
  /**
   * 경기 길이(분). 주면 종료 시각을 `startsAt + durationMinutes` 로 만든다.
   * **종료 시각을 직접 받지 않는다** — 시작보다 이른 종료를 만들 수 있는 입력을 두지 않는다.
   */
  durationMinutes?: number;
  placeName?: string;
  placeAddress?: string;
  title?: string;
}

/** `POST /admin/league-matches/:leagueId/fixtures/manual/batch` — 만든 순서대로의 경기 id. */
export interface V1CreateManualLeagueFixturesResult {
  leagueId: string;
  teamMatchIds: string[];
}

/** `POST /admin/league-matches/:leagueId/previous-season-teams` */
export interface V1AddPreviousSeasonTeamsResult {
  leagueId: string;
  teamIds: string[];
  carriedPlayerCount: number;
  hasExistingFixtures: boolean;
}

/** `POST /admin/league-matches/:leagueId/fixtures/template` */
export interface V1ApplyLeagueTemplatePayload extends V1PlaceSnapshotPayload {
  /** 3~20. */
  teamCount: number;
  legs: number;
  /** 기존 일괄 생성과 같은 모양 — 날짜 목록이 정본이다. */
  schedule: V1LeagueFixtureScheduleTemplate;
  /** 하루 경기 수(전 팀 합계, 1~50). 비우면 하루 한 라운드를 같은 시각에 시작한다. */
  gamesPerDay?: number;
  /** gamesPerDay 와 함께만. 비우면 서버가 경기 설정의 정규 시간을 쓴다. */
  gameDurationMinutes?: number;
  breakMinutes?: number;
  /** 모든 경기의 기본 장소. 비우면(키 없음) 서버가 '장소 미정' 을 쓴다. */
  placeName?: string;
  placeAddress?: string;
  /** 경기가 이미 있는 리그를 새 템플릿으로 바꿀 때만 true. */
  replaceExisting?: boolean;
}

/** `POST /admin/league-matches/:leagueId/fixtures/template/preview` — nothing is written. */
export interface V1PreviewLeagueTemplatePayload {
  teamCount: number;
  legs: number;
  /** 'HH:mm' (KST) every day starts at. */
  time: string;
  gamesPerDay?: number;
  gameDurationMinutes?: number;
  breakMinutes?: number;
}

export interface V1LeagueTemplatePreviewGame {
  round: number;
  /** 1-based position inside the day. */
  order: number;
  startTime: string;
  endTime: string | null;
  homePosition: number;
  awayPosition: number;
  /** Seats of this game that also played the game right before it. */
  backToBack: Array<{ position: number; games: number }>;
}

export interface V1LeagueTemplatePreviewDay {
  day: number;
  startTime: string;
  endTime: string | null;
  games: V1LeagueTemplatePreviewGame[];
}

export interface V1LeagueTemplatePreview {
  teamCount: number;
  legs: number;
  totalRounds: number;
  fixtureCount: number;
  gamesPerDay: number | null;
  days: V1LeagueTemplatePreviewDay[];
  checks: {
    duplicateMeetings: number;
    missingMeetings: number;
    backToBackRuns: Array<{ day: number; position: number; fromOrder: number; toOrder: number; games: number }>;
  };
}

export interface V1ApplyLeagueTemplateResult {
  slots: number;
  fixtures: number;
}
