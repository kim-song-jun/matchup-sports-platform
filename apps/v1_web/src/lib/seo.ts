import type { Metadata } from 'next';
import { cache } from 'react';
import type { PublicMatchDetail, PublicTeamRecordsResponse } from '@/components/public-game-records/types';
import { bracketIntroLine, competitionFormatSearchLabel, isLeagueCompetition } from '@/lib/competition-kind';
import {
  formatEntryFee,
  formatTournamentDateLong,
  formatTournamentDateRangeLong,
  formatTournamentDateTimeLong,
  formatTournamentDateTimeMedium,
} from '@/lib/date-utils';
import { socialImageSrc } from '@/lib/og-image';
import { maskContactNumbers } from '@/lib/public-text';
import { serverFetchSignal } from '@/lib/server-fetch-timeout';
import { competitionFixtureName } from '@/lib/tournament-round-label';
import { resolveTournamentRegistrationBlock } from '@/lib/tournament-registration-availability';
import type { ApiEnvelope, V1Match, V1TournamentDetail, V1TournamentStatus } from '@/types/api';

const DEFAULT_SITE_ORIGIN = 'https://teameet.co.kr';
/**
 * 커버가 없는 페이지의 링크 미리보기. `app/opengraph-image.tsx` 가 이 경로·크기로 그린다.
 * 카카오톡·페이스북·X 의 큰 카드 규격(1.91:1)이라 정사각 앱 아이콘처럼 잘리지 않는다.
 */
export const DEFAULT_SOCIAL_IMAGE = { path: '/opengraph-image', width: 1200, height: 630 } as const;

export const NOTICES_FEED_PATH = '/notices/feed.xml';

/** 탭·공유 제목의 꼬리. 같은 영문 이름의 해외 서비스와 겹치지 않도록 검색어와 같은 한글 상호를 쓴다. */
export const SITE_TITLE_TAIL = '팀밋';
export const SITE_TITLE_TEMPLATE = `%s | ${SITE_TITLE_TAIL}`;

const SITE_BRAND_IN_TITLE = /팀밋|teameet/i;

/** 제목에 상호가 이미 있으면 꼬리를 또 붙이지 않는다 — 「팀밋 — … | 팀밋」 처럼 상호가 두 번 나온다. */
export function withSiteTitleTail(title: string): string {
  return SITE_BRAND_IN_TITLE.test(title) ? title : `${title} | ${SITE_TITLE_TAIL}`;
}

/** Metadata `title` 값. 상호가 이미 있는 제목은 루트 template 을 건너뛰도록 `absolute` 로 낸다. */
export function pageTitle(title: string): NonNullable<Metadata['title']> {
  return SITE_BRAND_IN_TITLE.test(title) ? { absolute: title } : title;
}

/**
 * RSS 자동 발견 링크. Next 는 `alternates` 를 세그먼트마다 **통째로 교체**하므로, 레이아웃에만 두면
 * canonical 을 선언하는 공개 페이지에서 사라진다 — 레이아웃과 buildPublicMetadata 가 같이 쓴다.
 */
export const SITE_FEED_ALTERNATE_TYPES = {
  'application/rss+xml': [{ url: NOTICES_FEED_PATH, title: 'Teameet 공지사항' }],
};

/**
 * 검색엔진 소유확인 메타(네이버·구글·빙). 정적 프리렌더 페이지(루트 `/` 포함)는 빌드 시점 값을 구워 두므로
 * 이 변수들은 Docker build-arg 로도 넘겨야 한다(deploy/Dockerfile.v1-web). 빈 값은 태그를 내보내지 않는다.
 */
export function buildSiteVerification(): Metadata['verification'] | undefined {
  const naver = process.env.NAVER_SITE_VERIFICATION?.trim();
  const google = process.env.GOOGLE_SITE_VERIFICATION?.trim();
  const bing = process.env.BING_SITE_VERIFICATION?.trim();
  const other: Record<string, string> = {};
  if (naver) other['naver-site-verification'] = naver;
  if (bing) other['msvalidate.01'] = bing;
  if (!google && Object.keys(other).length === 0) return undefined;
  return {
    ...(google ? { google } : {}),
    ...(Object.keys(other).length > 0 ? { other } : {}),
  };
}

type PublicMetadataBase = {
  title: string;
  description: string;
  image?: string | null;
  /** 정사각 이미지(팀 로고 등). X 의 큰 카드는 1.91:1 로 잘라 위아래가 잘리므로 작은 카드로 보낸다. */
  squareImage?: boolean;
  type?: 'website' | 'article';
};

type PublicMetadataInput = PublicMetadataBase &
  (
    | {
        path: string;
        /** false 면 링크 미리보기 태그는 그대로 내고 검색 색인만 막는다(비공개 일정처럼 주소를 알려도 되는 화면). */
        indexable?: boolean;
      }
    | {
        /**
         * 주소 자체가 접근 수단인 화면(초대 링크). og:url·canonical 을 내지 않는다 — 미리보기 스크랩 캐시(카카오톡 등)와
         * 검색엔진이 토큰을 회수 뒤에도 쥐고 있으면 안 된다. 플랫폼은 og:url 이 없으면 공유된 주소 그대로를 쓴다.
         */
        path: null;
        indexable: false;
      }
  );

export function getSiteOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!configured) return DEFAULT_SITE_ORIGIN;

  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return DEFAULT_SITE_ORIGIN;
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
      return DEFAULT_SITE_ORIGIN;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_SITE_ORIGIN;
  }
}

export function absoluteSiteUrl(pathname: string): string {
  return new URL(pathname, `${getSiteOrigin()}/`).toString();
}

export function buildPublicMetadata({
  title,
  description,
  path,
  image,
  squareImage = false,
  type = 'website',
  indexable = true,
}: PublicMetadataInput): Metadata {
  const socialTitle = withSiteTitleTail(title);
  const imageUrl = socialImageSrc(image || DEFAULT_SOCIAL_IMAGE.path);
  // 크기를 아는 건 기본 이미지뿐이다 — 업로드 커버는 비율이 제각각이라 추측해 적지 않는다.
  const ogImage = image
    ? { url: imageUrl, alt: title }
    : { url: imageUrl, width: DEFAULT_SOCIAL_IMAGE.width, height: DEFAULT_SOCIAL_IMAGE.height, alt: title };

  return {
    title: pageTitle(title),
    description,
    ...(indexable && path !== null ? { alternates: { canonical: path, types: SITE_FEED_ALTERNATE_TYPES } } : {}),
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      type,
      locale: 'ko_KR',
      siteName: 'Teameet',
      title: socialTitle,
      description,
      ...(path === null ? {} : { url: path }),
      images: [ogImage],
    },
    twitter: {
      card: image && squareImage ? 'summary' : 'summary_large_image',
      title: socialTitle,
      description,
      images: [imageUrl],
    },
  };
}

/**
 * 팀 목록·상세의 메타 설명 폴백 문구.
 *
 * 종목·지역은 둘 다 없을 수 있는데(마스터 미연결 팀 등), 템플릿에 그대로 끼우면
 * "undefined · null에서 활동하는 …" 이 검색 결과에 그대로 노출된다. 있는 조각만 조합한다.
 */
export function teamDescriptionFallback(
  teamName: string,
  sportName?: string | null,
  regionName?: string | null,
): string {
  const sport = sportName?.trim();
  const region = regionName?.trim();
  const entityName = teamName.trim().endsWith('팀') ? teamName.trim() : `${teamName.trim()} 팀`;
  if (sport && region) return `${sport} · ${region}에서 활동하는 ${entityName}을 만나보세요.`;
  if (region) return `${region}에서 활동하는 ${entityName}을 만나보세요.`;
  if (sport) return `${sport}을 함께할 ${entityName}을 만나보세요.`;
  return `${entityName}을 만나보세요.`;
}

/**
 * 매치·팀매치 상세의 메타 설명 폴백. 상세 응답은 종목·장소를 `sport.name`·`place.name` 에 담아
 * 평평한 `sportName`·`placeName` 이 비어 있을 수 있다 — 있는 조각만 조합한다.
 */
export function matchDescriptionFallback(
  kind: '개인 매치' | '팀매치',
  sportName?: string | null,
  placeName?: string | null,
): string {
  const sport = sportName?.trim();
  const place = placeName?.trim();
  if (sport && place) return `${sport} · ${place}에서 열리는 ${kind} 정보를 확인해 보세요.`;
  if (place) return `${place}에서 열리는 ${kind} 정보를 확인해 보세요.`;
  if (sport) return `${sport} ${kind} 정보를 확인해 보세요.`;
  return `${kind} 정보를 확인해 보세요.`;
}

const MATCH_STATUS_PHRASE: Partial<Record<string, string>> = {
  recruiting: '모집 중',
  open: '모집 중',
  full: '정원 마감',
  closed: '모집 마감',
  expired: '모집 마감',
  cancelled: '취소됨',
  completed: '종료',
  in_progress: '진행 중',
  completion_pending: '종료 확인 중',
  on_hold: '보류',
  scheduled: '진행 확정',
};

/**
 * 개인 매치 상태 문구. 마감 시각이 지난 모집 중 매치와, 시작 전인데 마감이 지나 인원 부족으로 보류된 매치(API
 * `on_hold` — 목록은 「신청 마감」으로 묶는다)는 「모집 마감」이다. 시작 뒤의 보류만 「보류」.
 */
function matchStatusPhrase(match: Pick<V1Match, 'status' | 'displayState' | 'deadlineAt' | 'startsAt'>, now: Date): string | null {
  const state = match.displayState ?? match.status;
  if (state === 'on_hold' && Date.parse(match.startsAt) > now.getTime()) return '모집 마감';
  if (state === 'recruiting' || state === 'open') {
    const deadline = match.deadlineAt ? Date.parse(match.deadlineAt) : Number.NaN;
    if (deadline < now.getTime()) return '모집 마감';
  }
  return MATCH_STATUS_PHRASE[state] ?? null;
}

/**
 * 개인 매치 상세의 검색·공유 미리보기 설명. 호스트 소개글은 비어 있거나 짧은 경우가 많아 카카오톡 카드가
 * 언제·어디·몇 명인지 못 알려 준다 — 일시(KST) · 장소 · 종목 · 인원 · 상태를 앞에 두고 소개글은 뒤에 붙인다.
 * 일시·장소를 모두 모르면 사실 줄이 설명이 못 되므로 기본 문구로 둔다.
 */
export function buildMatchDescription(
  match: Pick<
    V1Match,
    | 'description'
    | 'sportName'
    | 'sport'
    | 'placeName'
    | 'place'
    | 'startsAt'
    | 'deadlineAt'
    | 'capacity'
    | 'participantCount'
    | 'status'
    | 'displayState'
  >,
  now: Date = new Date(),
): string {
  const sport = match.sport?.name ?? match.sportName;
  const place = match.place?.name ?? match.placeName;
  const when = formatTournamentDateTimeMedium(match.startsAt);
  const capacity = typeof match.capacity === 'number' && match.capacity > 0
    ? typeof match.participantCount === 'number'
      ? `모집 ${match.participantCount}/${match.capacity}명`
      : `정원 ${match.capacity}명`
    : null;
  const facts = when || place?.trim()
    ? [when, place?.trim(), sport?.trim(), capacity, matchStatusPhrase(match, now)].filter(Boolean).join(' · ')
    : '';
  const intro = match.description?.replace(/\s+/g, ' ').trim();
  const lead = intro && intro.length >= MIN_DESCRIPTION_LENGTH ? [facts, intro].filter(Boolean).join(' — ') : facts;
  return metadataDescription(lead, matchDescriptionFallback('개인 매치', sport, place));
}

export function buildNoIndexMetadata(title: string, description?: string): Metadata {
  return {
    title: pageTitle(title),
    ...(description ? { description } : {}),
    robots: { index: false, follow: false, nocache: true },
  };
}

// 이보다 짧은 사용자 입력("dfd"·"ㅇㅇ")은 검색 결과·AI 요약에 쓸 설명이 못 된다 — 종목·장소가 든 기본 문구가 낫다.
const MIN_DESCRIPTION_LENGTH = 15;

const METRO_CITIES = ['서울', '부산', '대구', '인천', '광주', '대전', '울산'];
// 긴 도 이름은 주소 표기가 여러 가지라 짧은 이름으로 모은다.
const PROVINCES: Record<string, readonly string[]> = {
  경기: ['경기도'],
  강원: ['강원도', '강원특별자치도'],
  충북: ['충청북도'],
  충남: ['충청남도'],
  전북: ['전라북도', '전북특별자치도'],
  전남: ['전라남도'],
  경북: ['경상북도'],
  경남: ['경상남도'],
  제주: ['제주도', '제주특별자치도'],
};
// 시·군 이름만으로는 다른 지역과 헷갈려 도 이름을 함께 적는다(경기 광주 ↔ 광주광역시, 강원 고성 ↔ 경남 고성).
const AMBIGUOUS_CITIES = ['광주', '고성'];

/** 주소 앞부분에서 읽은 지역. `label` 은 제목용, `district` 는 시·군·구까지의 설명용. 형식을 모르면 null. */
function addressRegion(address: string | null | undefined): { label: string; district: string } | null {
  const [first = '', second = '', third = ''] = address?.trim().split(/\s+/) ?? [];
  if (/^세종(시|특별자치시)?$/.test(first)) return { label: '세종', district: '세종' };

  const metro = METRO_CITIES.find((name) => [name, `${name}특별시`, `${name}광역시`].includes(first) || (name !== '광주' && first === `${name}시`));
  if (metro) {
    if (!/^\S+[구군]$/.test(second)) return null;
    return { label: `${metro} ${second}`, district: `${metro} ${second}` };
  }

  const province = Object.keys(PROVINCES).find((name) => first === name || PROVINCES[name].includes(first));
  if (!province || !/^\S+[시군]$/.test(second)) return null;
  const city = second.slice(0, -1);
  const ward = second.endsWith('시') && /^\S+구$/.test(third) ? ` ${third}` : '';
  return {
    label: AMBIGUOUS_CITIES.includes(city) ? `${province} ${city}` : city,
    district: `${province} ${second}${ward}`,
  };
}

/** 검색 문구에 붙이는 부문. 남성부는 유치부·학년부도 같은 값이라 적지 않고, 이름에 이미 있으면 뺀다. */
function divisionLabel(tournament: Pick<V1TournamentDetail, 'title' | 'genderCategory'>): string | null {
  if (/여성|여자|혼성/.test(tournament.title)) return null;
  if (tournament.genderCategory === 'female') return '여성';
  return tournament.genderCategory === 'mixed' ? '혼성' : null;
}

/** 운영자가 정한 이름을 보존하면서 이름에 없는 지역·부문·종목 유형만 검색 제목에 덧붙인다. */
export function buildTournamentTitle(
  tournament: Pick<V1TournamentDetail, 'title' | 'sport' | 'kind' | 'venueAddress' | 'genderCategory'>,
): string {
  const compactTitle = tournament.title.replace(/\s+/g, '');
  const region = addressRegion(tournament.venueAddress)?.label;
  // 「중구」처럼 한 글자만 남는 이름은 접미사를 떼지 않는다 — 「중」은 아무 제목에나 들어 있다.
  const regionNamed = region?.split(' ').every((word) => compactTitle.includes(word.replace(/(?<=..)[구군]$/, '')));
  const context = `${tournament.sport.name} ${tournament.kind === 'regular_league' ? '리그' : '대회'}`;
  const extras = [
    regionNamed ? null : region,
    divisionLabel(tournament),
    compactTitle.includes(context.replace(/\s+/g, '')) ? null : context,
  ].filter(Boolean).join(' ');
  return extras ? `${tournament.title} · ${extras}` : tournament.title;
}

export function metadataDescription(value: string | null | undefined, fallback: string): string {
  // 번호는 길이 판정과 자르기 전에 가린다 — 자르기 경계에서 앞자리만 남아 드러나는 일을 막는다.
  // fallback 도 제목처럼 사용자 글일 수 있어 같은 정리를 거친다.
  const clean = (text: string | null | undefined) => maskContactNumbers(text?.replace(/\s+/g, ' ')).trim();
  const normalized = clean(value);
  if (!normalized || normalized.length < MIN_DESCRIPTION_LENGTH) return clean(fallback);
  return normalized.length > 155 ? `${normalized.slice(0, 152).trimEnd()}…` : normalized;
}

const TOURNAMENT_STATUS_PHRASE: Partial<Record<V1TournamentStatus, string>> = {
  closed: '신청 마감',
  in_progress: '진행 중',
  completed: '대회 종료',
  cancelled: '대회 취소',
};

/** 대회 상세·하위 화면 설명이 함께 쓰는 앞쪽 사실: 일정 · 장소 · 종목과 방식. */
function tournamentFactParts(
  tournament: Pick<V1TournamentDetail, 'sport' | 'format' | 'kind' | 'scheduledAt' | 'scheduledEndAt' | 'venue'>,
): Array<string | null> {
  return [
    tournament.scheduledAt ? formatTournamentDateRangeLong(tournament.scheduledAt, tournament.scheduledEndAt) : null,
    tournament.venue?.trim() || null,
    `${tournament.sport.name} ${competitionFormatSearchLabel(tournament)}`,
  ];
}

/**
 * 대회 검색 설명문. 주최자 소개는 이모지 한 줄("⚽️ 5대5 풋살 ⚽️")인 경우가 많아 검색 결과·AI 요약이
 * 일정도 장소도 모른다 — 대회 이름(부문)과 사람이 대회를 고를 때 묻는 사실(언제·어디·방식·참가비·자리)을 앞에 둔다.
 */
export function buildTournamentDescription(
  tournament: Pick<
    V1TournamentDetail,
    | 'title'
    | 'sport'
    | 'format'
    | 'kind'
    | 'status'
    | 'scheduledAt'
    | 'scheduledEndAt'
    | 'venue'
    | 'venueAddress'
    | 'genderCategory'
    | 'entryFee'
    | 'entryFeeConfigured'
    | 'teamCount'
    | 'confirmedCount'
    | 'pendingPaymentCount'
    | 'registrationDeadlineAt'
    | 'prizeSummary'
    | 'promoListSubtitle'
  >,
): string {
  const [when, venue, competition] = tournamentFactParts(tournament);
  const district = addressRegion(tournament.venueAddress)?.district;
  // 부문만 다른 대회는 일정·장소·방식·참가비가 같아 이름이 없으면 설명이 글자 하나 안 다르다.
  const facts = [
    tournament.title.trim() || null,
    when,
    venue && district ? `${venue}(${district})` : venue,
    [divisionLabel(tournament), competition].filter(Boolean).join(' '),
    // 미설정 리그의 entryFee 0 은 '무료' 가 아니라 미확정이다.
    tournament.kind === 'regular_league' && !tournament.entryFeeConfigured
      ? null
      : `참가비 ${formatEntryFee(tournament.entryFee)}`,
  ];
  const block = resolveTournamentRegistrationBlock(tournament);
  if (tournament.status === 'open') {
    if (tournament.kind !== 'regular_league' && tournament.teamCount) facts.push(`${tournament.teamCount}팀 중 ${tournament.confirmedCount}팀 확정`);
    if (block === 'deadline_passed') facts.push('신청 마감됨');
    else if (block === 'capacity_full') facts.push('정원 마감');
    if (tournament.registrationDeadlineAt) facts.push(`신청 마감 ${formatTournamentDateLong(tournament.registrationDeadlineAt)}`);
  } else {
    facts.push(TOURNAMENT_STATUS_PHRASE[tournament.status] ?? null);
  }
  facts.push(tournament.prizeSummary?.trim() || null);
  const factLine = facts.filter(Boolean).join(' · ');
  const organizerLine = tournament.promoListSubtitle?.replace(/\s+/g, ' ').trim();
  return metadataDescription(
    organizerLine && organizerLine.length >= MIN_DESCRIPTION_LENGTH ? `${factLine} — ${organizerLine}` : factLine,
    `${tournament.sport.name} 대회의 일정, 참가 조건과 경기 정보를 확인해 보세요.`,
  );
}

type TournamentSubpageSection = 'bracket' | 'results' | 'awards';

const SUBPAGE_PURPOSE: Record<Exclude<TournamentSubpageSection, 'bracket'>, string> = {
  results: '경기별 결과와 기록을 확인하세요.',
  awards: 'MVP와 개인 시상 결과를 확인하세요.',
};

/**
 * 대회 하위 화면(대진표·결과·시상) 검색 설명. 화면 목적 한 문장 뒤에 일정·장소·방식·진행 상태를 붙여
 * 같은 대회의 상세·하위 화면끼리, 대회끼리 설명이 갈리게 한다. 일정·장소는 알 때만, 종목·방식은 항상, 상태 문구는 신청 마감·진행 중·종료·취소일 때만(모집 중 등은 없음) 붙는다.
 */
export function buildTournamentSubpageDescription(
  tournament: Pick<
    V1TournamentDetail,
    'title' | 'sport' | 'format' | 'kind' | 'status' | 'scheduledAt' | 'scheduledEndAt' | 'venue'
  >,
  section: TournamentSubpageSection,
): string {
  const purpose = section === 'bracket'
    ? isLeagueCompetition(tournament)
      ? bracketIntroLine(tournament)
      : '조별 순위와 토너먼트 대진표를 확인하세요.'
    : SUBPAGE_PURPOSE[section];
  const facts = [...tournamentFactParts(tournament), TOURNAMENT_STATUS_PHRASE[tournament.status] ?? null]
    .filter(Boolean)
    .join(' · ');
  return metadataDescription(`${tournament.title}의 ${purpose} ${facts}`, `${tournament.title}의 ${purpose}`);
}

/** 확정 결과만 점수 문장이 된다 — 진행 중·확정 전 점수는 검색 결과·AI 답변에 인용되면 안 된다. */
export function officialScoreText(
  match: Pick<PublicMatchDetail, 'scoreStatus' | 'score'>,
  home: string,
  away: string,
): string | null {
  if (match.scoreStatus !== 'official' || !match.score) return null;
  const penalties = match.score.penalties
    ? ` (승부차기 ${match.score.penalties.home} : ${match.score.penalties.away})`
    : '';
  return `최종 스코어 ${home} ${match.score.home} : ${match.score.away} ${away}${penalties}`;
}

/** 구장 이름이 장소 이름과 같은 경기(운영자가 같은 값을 두 칸에 넣은 행)는 한 번만 적는다. */
export function fixtureVenueText(match: Pick<PublicMatchDetail, 'venue' | 'fieldName'>): string {
  const venue = match.venue?.trim() ?? '';
  const field = match.fieldName?.trim() ?? '';
  return field && field !== venue ? [venue, field].filter(Boolean).join(' ') : venue;
}

/**
 * 대회 경기 상세 제목. 같은 두 팀이 한 대회에서 다시 만나면(조별리그 뒤 결선 등) 팀 이름만으로는
 * 제목이 같아지므로 라운드·조 이름을 붙여 가른다.
 */
export function buildFixtureTitle(
  match: Pick<PublicMatchDetail, 'tournamentTitle' | 'displayTitle' | 'round' | 'groupName' | 'legNumber' | 'home' | 'away'>,
): string {
  const home = match.home?.teamName ?? '미정';
  const away = match.away?.teamName ?? '미정';
  const fixtureName = competitionFixtureName(match).trim();
  return `${home} vs ${away}${fixtureName ? ` · ${fixtureName}` : ''} | ${match.tournamentTitle}`;
}

/**
 * 리그 경기 상세 제목. 대진 제목은 주차까지만 말해서 같은 주차의 경기가 모두 같은 제목이 되므로
 * 맞붙는 두 팀을 덧붙인다(한쪽만 알면 모르는 쪽은 「미정」). 둘 다 모르면 저장된 제목 그대로다.
 */
export function buildLeagueFixtureTitle(
  title: string,
  teams: { readonly host?: string | null; readonly opponent?: string | null },
): string {
  const host = teams.host?.trim();
  const opponent = teams.opponent?.trim();
  if (!host && !opponent) return title;
  return `${title} · ${host || '미정'} vs ${opponent || '미정'}`;
}

/** 리그 경기 상세 검색 설명 — 리그 · 일정 · 장소를 앞에 두고, 아는 것만 적는다. */
export function buildLeagueFixtureDescription(input: {
  readonly leagueTitle: string;
  readonly startsAt: string | null | undefined;
  readonly placeName?: string | null;
}): string {
  const parts = [input.leagueTitle, formatTournamentDateTimeLong(input.startsAt), input.placeName].filter(Boolean);
  return `${parts.join(' · ')}. 리그 경기의 일정과 결과를 확인해 보세요.`;
}

/**
 * 경기 상세 검색 설명. 같은 대회 경기는 대회명·라운드가 같아 제목만으로는 서로 갈리지 않으므로
 * 팀 · 일정 · 장소 · 확정 점수를 앞에 둔다. 일정이 미정이면 날짜는 적지 않고(가짜 날짜 금지),
 * 날짜·확정 점수·장소가 모두 없을 때만 기본 문구로 둔다.
 */
export function buildFixtureDescription(
  match: Pick<
    PublicMatchDetail,
    | 'tournamentTitle'
    | 'displayTitle'
    | 'round'
    | 'groupName'
    | 'legNumber'
    | 'scheduledAt'
    | 'venue'
    | 'fieldName'
    | 'home'
    | 'away'
    | 'status'
    | 'scoreStatus'
    | 'score'
  >,
): string {
  const fixtureName = `${match.tournamentTitle} ${competitionFixtureName(match)}`;
  const fallback = `${fixtureName} 경기 기록을 확인하세요.`;

  const home = match.home?.teamName ?? '미정';
  const away = match.away?.teamName ?? '미정';
  const score = officialScoreText(match, home, away);
  const venue = fixtureVenueText(match);
  if (!match.scheduledAt && !score && !venue) return metadataDescription(null, fallback);
  const facts = [
    score ?? `${home} vs ${away}`,
    match.status === 'cancelled' ? '취소된 경기' : null,
    match.scheduledAt ? formatTournamentDateTimeLong(match.scheduledAt) : null,
    venue || null,
  ];
  return metadataDescription(`${facts.filter(Boolean).join(' · ')} — ${fixtureName} 경기 일정과 득점·카드 기록을 확인하세요.`, fallback);
}

/** 팀 전적 검색 설명. 공식 경기가 하나도 없으면 전적 숫자를 적지 않는다. */
export function buildTeamRecordsDescription(
  records: Pick<PublicTeamRecordsResponse, 'teamName' | 'summary' | 'availableSeasons'>,
): string {
  const { played, won, drawn, lost } = records.summary;
  const lead = `${records.teamName}의 공식 경기 전적과 최근 결과를 확인하세요.`;
  if (played <= 0) return metadataDescription(lead, lead);
  const seasons = records.availableSeasons;
  const seasonRange = seasons.length > 1 ? `${seasons[seasons.length - 1]}~${seasons[0]}년 ` : seasons.length === 1 ? `${seasons[0]}년 ` : '';
  return metadataDescription(`${lead} ${seasonRange}공식 ${played}경기 ${won}승 ${drawn}무 ${lost}패`, lead);
}

// A fetch carrying an AbortSignal opts out of Next's per-render request memoization, so the
// de-duplication generateMetadata and the page body relied on is done here, keyed by primitives.
const readPublicV1 = cache(async (path: string, noStore: boolean, routeLabel: string): Promise<{ data: unknown; fetchedAt?: number } | null> => {
  const response = await fetch(`${getInternalApiOrigin()}/api/v1${path}`, {
    headers: { accept: 'application/json' },
    signal: serverFetchSignal(),
    ...(noStore ? { cache: 'no-store' as const } : { next: { revalidate: 300 } }),
  });

  if (isAbsentStatus(response.status) || !response.ok) await response.body?.cancel();
  if (isAbsentStatus(response.status)) return null;
  if (!response.ok) throw new Error(`SEO metadata request failed: ${routeLabel} (${response.status})`);

  const envelope = (await response.json()) as ApiEnvelope<unknown>;
  const fetchedAt = Date.parse(envelope.timestamp);
  return { data: envelope.data, ...(Number.isFinite(fetchedAt) ? { fetchedAt } : {}) };
});

// 404 와 410(Gone: 만료·회수된 초대 링크 등)은 둘 다 로그아웃 방문자에게 「없음」이다.
function isAbsentStatus(status: number): boolean {
  return status === 404 || status === 410;
}

type PublicReadOptions = {
  cache?: 'no-store';
  /**
   * Names the route in the error a failed read throws, in place of the request path. A path that carries a
   * secret (an invite token) must pass one, since that error ends up in server logs.
   */
  routeLabel?: string;
};

export async function fetchPublicV1<T>(path: string, options: PublicReadOptions = {}): Promise<T | null> {
  return ((await readPublicV1(path, options.cache === 'no-store', options.routeLabel ?? path))?.data ?? null) as T | null;
}

/**
 * Same read, plus when the API produced the response (epoch ms). A data-cached response keeps its original
 * time, so the client can tell how old a seed really is.
 */
export async function fetchPublicV1WithTime<T>(
  path: string,
  options: PublicReadOptions = {},
): Promise<{ data: T; fetchedAt?: number } | null> {
  const result = await readPublicV1(path, options.cache === 'no-store', options.routeLabel ?? path);
  return result && result.data != null ? (result as { data: T; fetchedAt?: number }) : null;
}

function getInternalApiOrigin(): string {
  const configured = process.env.INTERNAL_API_ORIGIN
    ?? process.env.NEXT_PUBLIC_API_URL?.replace(/\/api\/v1\/?$/, '');
  if (configured) return configured.replace(/\/$/, '');
  return process.env.NODE_ENV === 'production' ? 'http://v1_api:8121' : 'http://localhost:8121';
}
