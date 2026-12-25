import { OFFICIAL_SURFACES } from '@/lib/official-surfaces';
import { maskContactNumbers } from '@/lib/public-text';
import { absoluteSiteUrl, buildTournamentDescription, DEFAULT_SOCIAL_IMAGE, getSiteOrigin } from '@/lib/seo';
import { resolveTeamLogoUrl } from '@/lib/team-logo-presets';
import { canStartTournamentRegistration } from '@/lib/tournament-registration-availability';
import type {
  V1Match,
  V1Notice,
  V1TeamDetail,
  V1TeamMatch,
  V1TournamentDetail,
  V1TournamentStatus,
} from '@/types/api';

/**
 * JSON-LD(schema.org 구조화 데이터) 빌더.
 *
 * 두 가지 규약을 지킨다:
 *
 * 1. **가시 텍스트와 100% 일치.** 화면에 없는 사실을 LD에만 넣으면 검색엔진이 스팸으로
 *    판정한다. 여기 들어가는 필드는 전부 해당 화면이 실제로 렌더하는 값이다
 *    (대회 상세: 종목·일정·장소·참가비·참가 팀 / 팀 상세: 종목·지역·소개 /
 *    매치·팀매치: 종목·일정·구장·구 단위 지역·상태·팀 / 공지: 제목·날짜).
 *    예외 둘: 자유 입력(매치·팀매치 제목, 팀 소개)에 든 연락처 번호는 `maskContactNumbers`
 *    로 가려 싣는다. 대회·경기의 `description` 은 검색 결과에 쓰는 메타 설명과 같은 문장이다 —
 *    주최자 홍보 부제처럼 상세 화면이 직접 그리지 않는 공개 문구가 들어갈 수 있다.
 * 2. **엔티티는 전역에서 하나의 `@id`.** 페이지마다 Organization을 새로 선언하면
 *    검색엔진·LLM 안에서 같은 실체가 여러 개로 쪼개진다. 조직·사이트는 루트 레이아웃에서
 *    한 번만 선언하고, 개별 페이지는 `@id`로 참조만 한다.
 */

export const ORGANIZATION_NAME = 'Teameet';
export const ORGANIZATION_ALTERNATE_NAME = '팀밋';

export function organizationId(): string {
  return `${getSiteOrigin()}/#organization`;
}

export function websiteId(): string {
  return `${getSiteOrigin()}/#website`;
}

export type JsonLdNode = Record<string, unknown>;

/**
 * 이미지 URL 을 절대 URL 로 만든다.
 *
 * API 는 이미지를 `/uploads/...` 같은 **루트-상대 경로로만** 내려준다(실측: 대회·팀 응답의
 * 이미지 URL 전부 상대). `og:image` 는 Next 가 `metadataBase` 로 절대화해 주지만 JSON-LD 는
 * 우리가 직접 넣는 값이라 그 보정을 받지 못한다 — 상대 경로로 나가면 크롤러가 이미지를
 * 해석하지 못할 수 있다.
 */
export function absoluteImageUrl(value: string): string {
  return /^https?:\/\//i.test(value) ? value : absoluteSiteUrl(value);
}

/** 대표 이미지가 없는 페이지의 og:image 와 같은 기본 이미지 주소. */
export function defaultSocialImageUrl(): string {
  return absoluteSiteUrl(DEFAULT_SOCIAL_IMAGE.path);
}


/**
 * 루트 레이아웃에서 1회만 렌더한다. Organization과 WebSite를 `@graph`로 묶어
 * "이 사이트를 운영하는 조직"과 "사이트" 사이의 관계를 명시한다.
 * 연락 이메일은 공개 페이지 푸터·문의 페이지와 같은 어드민 설정(`fetchPublicSiteInfo`)에서 받는다.
 */
export function buildSiteIdentityLd({ contactEmail }: { readonly contactEmail: string }): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organizationId(),
        name: ORGANIZATION_NAME,
        alternateName: ORGANIZATION_ALTERNATE_NAME,
        url: absoluteSiteUrl('/'),
        logo: absoluteSiteUrl('/brand/icon-512.png'),
        description:
          '축구·풋살·러닝·수영 생활체육의 팀·매치를 잇는 멀티스포츠 매칭 플랫폼. 축구·풋살 아마추어 대회도 함께 운영.',
        sameAs: [...OFFICIAL_SURFACES],
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          email: contactEmail,
          availableLanguage: ['ko'],
        },
      },
      {
        '@type': 'WebSite',
        '@id': websiteId(),
        url: absoluteSiteUrl('/'),
        name: ORGANIZATION_NAME,
        alternateName: [ORGANIZATION_ALTERNATE_NAME],
        inLanguage: 'ko-KR',
        publisher: { '@id': organizationId() },
      },
    ],
  };
}

/**
 * schema.org의 eventStatus는 4개 값만 인정한다. 우리 상태 6종 중 취소만 별도 값이 있고
 * 나머지(모집중·마감·진행중·완료)는 전부 "예정대로 진행"에 해당한다 — 없는 값을 만들어
 * 넣지 않고 표준 어휘로만 매핑한다.
 */
function eventStatusOf(status: V1TournamentStatus): string {
  if (status === 'cancelled') return 'https://schema.org/EventCancelled';
  return 'https://schema.org/EventScheduled';
}

function placeNode(tournament: V1TournamentDetail): JsonLdNode | null {
  if (!tournament.venue) return null;
  const place: JsonLdNode = {
    '@type': 'Place',
    name: tournament.venue,
  };
  // 매치·팀 장소와 같이 국가는 늘 싣고, 도로명은 등록된 값이 있을 때만 싣는다.
  const venueAddress = tournament.venueAddress?.trim();
  place.address = {
    '@type': 'PostalAddress',
    addressCountry: 'KR',
    ...(venueAddress ? { streetAddress: venueAddress } : {}),
  };
  // 좌표는 지오코딩에 성공한 대회만 갖는다(카카오 로컬 API 미설정/검색 실패 시 null).
  if (typeof tournament.latitude === 'number' && typeof tournament.longitude === 'number') {
    place.geo = {
      '@type': 'GeoCoordinates',
      latitude: tournament.latitude,
      longitude: tournament.longitude,
    };
  }
  return place;
}

export function buildSportsEventLd(
  tournament: V1TournamentDetail,
  options: { readonly image?: string | null } = {},
): JsonLdNode | null {
  // startDate는 SportsEvent의 사실상 필수 필드다. 일정 미정 대회에 가짜 날짜를 채우느니
  // LD 자체를 내보내지 않는다 — 틀린 구조화 데이터는 없는 것보다 나쁘다.
  if (!tournament.scheduledAt) return null;

  const url = absoluteSiteUrl(`/tournaments/${tournament.id}`);
  const node: JsonLdNode = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    '@id': `${url}#event`,
    name: tournament.title,
    url,
    sport: tournament.sport.name,
    startDate: tournament.scheduledAt,
    eventStatus: eventStatusOf(tournament.status),
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    inLanguage: 'ko-KR',
    organizer: { '@id': organizationId() },
  };
  // 참가비를 정하지 않은 리그는 '무료'도 가격도 말하지 않는다 — 화면이 숨기는 값을 LD 가 내보내면 안 된다.
  const feeUnset = tournament.kind === 'regular_league' && !tournament.entryFeeConfigured;
  if (!feeUnset) node.isAccessibleForFree = tournament.entryFee === 0;

  if (tournament.scheduledEndAt) node.endDate = tournament.scheduledEndAt;

  const place = placeNode(tournament);
  if (place) node.location = place;

  const image = options.image ?? tournament.coverImageUrl;
  node.image = image ? absoluteImageUrl(image) : defaultSocialImageUrl();
  node.description = buildTournamentDescription(tournament);

  // 참가비는 화면(참가 안내)에 그대로 노출되는 값이다. 무료 대회도 price 0으로 명시해야
  // 답변엔진이 "참가비 얼마"라는 질문에 이 페이지를 근거로 쓸 수 있다.
  if (!feeUnset) {
    node.offers = {
      '@type': 'Offer',
      price: tournament.entryFee,
      priceCurrency: 'KRW',
      url,
      availability:
        canStartTournamentRegistration(tournament)
          ? 'https://schema.org/InStock'
          : 'https://schema.org/SoldOut',
      ...(tournament.registrationDeadlineAt ? { validThrough: tournament.registrationDeadlineAt } : {}),
    };
  }

  // 참가 팀 수는 화면에 노출되지만 LD 에는 싣지 않는다 — `maximumAttendeeCapacity` 는
  // '최대 참석 인원(개인)'을 뜻해서 팀 수를 넣으면 값의 의미가 어긋난다. 팀 수를 담을
  // 마땅한 표준 필드가 없으므로, 맞지 않는 필드에 억지로 넣느니 뺀다(멤버 수와 같은 이유).

  return node;
}

/**
 * 매치·팀매치 상태 → eventStatus. 모집 실패로 열리지 않은 경기(`expired`)는 schema.org 에
 * 맞는 값이 없어 필드를 비운다 — "예정대로"라고 단정하면 틀린 사실이 된다.
 * 끝난 경기(`completed`)도 EventScheduled 다: EventStatusType 에 "완료" 값은 없고(EventCompleted 는
 * 존재하지 않는 값), 예정대로 열렸다는 뜻이라 맞다. 종료 여부는 endDate 가 전한다.
 */
function matchEventStatusOf(status: string): string | null {
  if (status === 'cancelled') return 'https://schema.org/EventCancelled';
  if (status === 'expired') return null;
  return 'https://schema.org/EventScheduled';
}

/**
 * 장소는 구장 이름과 구 단위 지역까지만 싣는다. 상세 주소(`place.address`)와 좌표는 화면에
 * 보이더라도 호스트가 적은 집·직장 위치일 수 있어 기계가 긁어 가는 필드로 내보내지 않는다.
 * 지역 표기는 상세 화면과 같은 우선순위(`region.name` → `regionName`)를 쓴다.
 */
function matchPlaceNode(match: V1Match | V1TeamMatch): JsonLdNode | null {
  const venue = (match.place?.name ?? match.placeName)?.trim();
  const region = (match.region?.name ?? match.regionName)?.trim();
  if (!venue && !region) return null;
  const place: JsonLdNode = {
    '@type': 'Place',
    name: venue || region,
    address: { '@type': 'PostalAddress', addressCountry: 'KR', ...(region ? { addressLocality: region } : {}) },
  };
  return place;
}

/** 줄바꿈·연속 공백을 한 칸으로 줄인 뒤 번호를 가린다 — 줄바꿈으로 끊어 쓴 번호도 마스킹이 잡도록. */
function maskedSingleLine(value: string | null | undefined): string {
  return maskContactNumbers(value?.replace(/\s+/g, ' ').trim());
}

/**
 * 호스트·참가자 이름과 설명·규칙·비용 메모는 싣지 않는다. 전부 사용자가 직접 적는 자유
 * 입력이라 실명·연락처가 섞일 수 있고, 개인 호스트는 공개 프로필(`/users/*`)도 색인 밖이다.
 */
function buildMatchEventBase(match: V1Match | V1TeamMatch, path: string): JsonLdNode | null {
  if (!match.startsAt) return null;
  const url = absoluteSiteUrl(path);
  const node: JsonLdNode = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    '@id': `${url}#event`,
    name: maskedSingleLine(match.title),
    url,
    sport: match.sport?.name ?? match.sportName,
    startDate: match.startsAt,
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    inLanguage: 'ko-KR',
  };
  if (match.endsAt) node.endDate = match.endsAt;
  const status = matchEventStatusOf(match.displayState ?? match.status);
  if (status) node.eventStatus = status;
  const place = matchPlaceNode(match);
  if (place) node.location = place;
  if (match.imageUrl) node.image = absoluteImageUrl(match.imageUrl);
  return node;
}

/** 팀 상세의 SportsTeam 과 같은 `@id` 로 이어 붙인다 — 팀 엔티티가 둘로 쪼개지지 않게. */
export function teamReference(teamId: string | null | undefined, name: string | null | undefined): JsonLdNode | null {
  const teamName = name?.trim();
  if (!teamName) return null;
  if (!teamId) return { '@type': 'SportsTeam', name: teamName };
  const url = absoluteSiteUrl(`/teams/${teamId}`);
  return { '@type': 'SportsTeam', '@id': `${url}#team`, name: teamName, url };
}

/** 맞붙는 두 팀. homeTeam·awayTeam 과 같은 팀을 이벤트 권장 필드 performer 로도 알린다. */
export function teamPerformers(home: JsonLdNode | null, away: JsonLdNode | null): JsonLdNode[] {
  return [home, away].filter((team): team is JsonLdNode => team !== null);
}

/**
 * 개인 매치. 주최자는 운영자가 연 모집(`platformManaged`)일 때만 조직으로 적는다 —
 * 사용자가 연 매치를 Teameet 이 주최했다고 쓰면 틀린 사실이다.
 */
export function buildMatchEventLd(match: V1Match, id: string): JsonLdNode | null {
  // 온라인 앱 경험은 실제 경기 이벤트가 아니므로 SportsEvent 구조화 데이터 대상이 아니에요.
  if (match.isOnline === true) return null;
  const node = buildMatchEventBase(match, `/matches/${id}`);
  if (!node) return null;
  if (match.platformManaged) node.organizer = { '@id': organizationId() };
  return node;
}

/**
 * 팀매치. 주최 팀 = homeTeam, 확정된 상대 팀 = awayTeam(화면의 "상대팀" 자리와 같다).
 * 플랫폼 모집(`platformManaged`)의 hostTeam 은 HOME 사이드로 배정된 팀일 뿐 주최자가 아니다 —
 * 화면도 "플랫폼 주관"으로 표시하므로 organizer 는 조직이다.
 */
export function buildTeamMatchEventLd(
  teamMatch: V1TeamMatch,
  id: string,
  // 리그 대진은 `/league-matches/:leagueId/fixtures/:id` 가 canonical 이라 경로를 받을 수 있고,
  // 그 페이지의 검색 메타 설명을 같은 문장으로 싣는다.
  // `image` 는 경기 자체 이미지가 없을 때 쓰는 리그 커버다(og:image 와 같은 값).
  options: { readonly path?: string; readonly description?: string; readonly image?: string | null } = {},
): JsonLdNode | null {
  const node = buildMatchEventBase(teamMatch, options.path ?? `/team-matches/${id}`);
  if (!node) return null;
  const host = teamReference(teamMatch.hostTeam?.teamId ?? teamMatch.hostTeamId, teamMatch.hostTeam?.name ?? teamMatch.hostTeamName);
  if (host) node.homeTeam = host;
  if (teamMatch.platformManaged) node.organizer = { '@id': organizationId() };
  else if (host) node.organizer = host;
  const opponent = teamReference(teamMatch.approvedOpponentTeam?.teamId, teamMatch.approvedOpponentTeam?.name);
  if (opponent) node.awayTeam = opponent;
  const performer = teamPerformers(host, opponent);
  if (performer.length > 0) node.performer = performer;
  if (options.description) node.description = options.description;
  if (!node.image && options.image) node.image = absoluteImageUrl(options.image);
  return node;
}

/**
 * 공지 상세. 작성·발행 주체는 운영 조직이므로 전역 `#organization` 을 참조한다.
 * 수정 시각이 없거나 발행 시각보다 이르면(예약 발행) 발행 시각을 쓴다 — dateModified 가
 * datePublished 보다 앞서면 검색엔진이 날짜 전체를 불신한다.
 */
export function buildNoticeArticleLd(notice: V1Notice, id: string): JsonLdNode | null {
  if (!notice.publishedAt) return null;
  const url = absoluteSiteUrl(`/notices/${id}`);
  const modified =
    notice.updatedAt && Date.parse(notice.updatedAt) > Date.parse(notice.publishedAt)
      ? notice.updatedAt
      : notice.publishedAt;
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    '@id': `${url}#article`,
    headline: notice.title,
    url,
    mainEntityOfPage: url,
    datePublished: notice.publishedAt,
    dateModified: modified,
    inLanguage: 'ko-KR',
    author: { '@id': organizationId() },
    publisher: { '@id': organizationId() },
    image: defaultSocialImageUrl(),
  };
}

/**
 * 화면에 보이는 지역 표기를 그대로 쓴다.
 *
 * 실측: 상세 응답은 `regionName` 에 표시용 전체 이름("서울 송파구" · "서울 전체")을 주고,
 * `region.name` 에는 하위 지역명만("송파구") 준다. 후자를 우선하면 LD 가 "송파구" 로 나가
 * 화면 표기와 어긋난다 — 구조화 데이터는 가시 텍스트와 같아야 한다. `regionName` 이 없을
 * 때만 부모 지역과 조합해 같은 형태를 만든다.
 */
export function displayRegionName(team: V1TeamDetail): string | null {
  const display = team.regionName?.trim();
  if (display) return display;
  const region = team.region;
  if (!region?.name) return null;
  return region.parentName ? `${region.parentName} ${region.name}` : region.name;
}

/**
 * 팀 **상세** 응답(`GET /teams/:id`)을 받는다 — 목록 응답(`V1Team`)이 아니다.
 *
 * 둘은 같은 값을 다른 자리에 담는다: 목록은 `logoUrl`·`introductionPreview` 를 최상위에 주는데,
 * 상세는 `profile.logoUrl`·`profile.introduction` 아래에 준다. 처음에 목록 타입으로 받아 쓴
 * 탓에 로고·커버·소개가 전부 `undefined` 가 되어 LD 에서 통째로 빠져 있었다(alpha 실측으로
 * 확인). 상세 화면에서만 쓰는 함수이므로 상세 구조 하나만 받는다.
 */
export function buildSportsTeamLd(team: V1TeamDetail): JsonLdNode {
  const id = team.id ?? team.teamId;
  const url = absoluteSiteUrl(`/teams/${id}`);
  const sportName = team.sport?.name ?? team.sportName;
  const regionName = displayRegionName(team);
  const node: JsonLdNode = {
    '@context': 'https://schema.org',
    '@type': 'SportsTeam',
    '@id': `${url}#team`,
    name: team.name,
    url,
    inLanguage: 'ko-KR',
    memberOf: { '@id': organizationId() },
  };

  if (sportName) node.sport = sportName;
  if (regionName) {
    node.location = {
      '@type': 'Place',
      name: regionName,
      address: { '@type': 'PostalAddress', addressCountry: 'KR', addressRegion: regionName },
    };
  }
  const description = maskedSingleLine(team.profile?.introduction);
  // 공백만 있는 소개는 필드를 아예 넣지 않는다 — 빈 description 은 없는 것만 못하다.
  if (description) node.description = description;
  const logoUrl = resolveTeamLogoUrl({ teamId: id, logoUrl: team.profile?.logoUrl });
  if (logoUrl) node.logo = absoluteImageUrl(logoUrl);
  const image = team.profile?.coverImageUrl || logoUrl;
  if (image) node.image = absoluteImageUrl(image);
  // 멤버 수는 화면에 "N명"으로 노출되지만 SportsTeam에 이를 담는 표준 필드가 없다.
  // `member`는 Person/Organization을 기대하고 `numberOfEmployees`는 팀이 아니라 회사용이다 —
  // 맞지 않는 필드에 억지로 넣느니 빼는 쪽이 구조화 데이터의 신뢰를 지킨다.

  return node;
}

export type BreadcrumbItem = { readonly name: string; readonly path: string };

export function buildBreadcrumbLd(items: readonly BreadcrumbItem[]): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteSiteUrl(item.path),
    })),
  };
}

/** 대회 하위 화면(대진표·결과·시상·후기)의 경로: 대회 > 대회명 > 화면명. */
export function buildTournamentSubpageBreadcrumbLd(
  tournament: { readonly id: string; readonly title: string },
  subpage: { readonly name: string; readonly segment: string },
): JsonLdNode {
  const root = `/tournaments/${encodeURIComponent(tournament.id)}`;
  return buildBreadcrumbLd([
    { name: '대회', path: '/tournaments' },
    { name: tournament.title, path: root },
    { name: subpage.name, path: `${root}/${subpage.segment}` },
  ]);
}

/** 팀 하위 화면(전적 등)의 경로: 팀 > 팀명 > 화면명. */
export function buildTeamSubpageBreadcrumbLd(
  team: { readonly id: string; readonly name: string },
  subpage: { readonly name: string; readonly segment: string },
): JsonLdNode {
  const root = `/teams/${encodeURIComponent(team.id)}`;
  return buildBreadcrumbLd([
    { name: '팀', path: '/teams' },
    { name: team.name, path: root },
    { name: subpage.name, path: `${root}/${subpage.segment}` },
  ]);
}

export type ItemListEntry = { readonly name: string; readonly path: string };

/**
 * 목록 페이지의 ItemList. 항목은 **서버 첫 화면에 실제로 그려진 카드와 같은 순서·같은 이름**
 * 이어야 한다(규약 1) — 전체 건수가 아니라 화면에 보이는 항목 수를 `numberOfItems` 로 쓴다.
 */
export function buildItemListLd(name: string, path: string, items: readonly ItemListEntry[]): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    url: absoluteSiteUrl(path),
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      url: absoluteSiteUrl(item.path),
    })),
  };
}

/**
 * `</script>`로 스크립트 태그를 조기 종료시키는 XSS를 막는다. JSON-LD는 script 태그
 * 안에 원문 그대로 들어가야 하므로(HTML 엔티티 이스케이프 불가) `<`를 유니코드
 * 이스케이프로 바꾸는 것이 표준 방어다 — JSON 파서는 `<`를 `<`로 되돌려 읽는다.
 */
export function serializeJsonLd(data: JsonLdNode): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
