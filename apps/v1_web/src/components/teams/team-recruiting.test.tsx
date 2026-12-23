/**
 * 팀원 모집 중 — /teams 가로 줄·목록 배지, '모집 중' 목록, 팀 상세 홈의 모집 한 줄 띠(2026-12-18 확정, 처음 카드 시안은 2026-12-07).
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TEAM_RECRUITMENT_MSW } from '@/test/msw/team-recruitment-handlers';
import type { V1RecruitingTeam, V1Sport } from '@/types/api';
import {
  buildTeamRecruitStrip,
  recruitingPreferences,
  TeamRecruitStrip,
  TeamRecruitingStrip,
  toRecruitingCard,
} from './team-recruiting';

const NOW = new Date(TEAM_RECRUITMENT_MSW.now);
const FUTSAL_ID = '7e5a0000-0000-4000-8000-00000000f00d';
const SOCCER_ID = '7e5a0000-0000-4000-8000-00000000500c';
const SPORTS: V1Sport[] = [
  { id: SOCCER_ID, name: '축구', levels: [], positionOptions: [{ code: 'GK', label: '골키퍼', goalkeeper: true }, { code: 'FW', label: '공격수', goalkeeper: false }] },
  { id: FUTSAL_ID, name: '풋살', levels: [], positionOptions: [...TEAM_RECRUITMENT_MSW.positionOptions] },
];
const SEOUL = { id: 'region-seoul', name: '서울', parentId: null };
const GANGSEO = { id: 'region-gangseo', name: '강서구', parentId: 'region-seoul' };

function recruitingTeam(overrides: Partial<V1RecruitingTeam> & { recruitment?: V1RecruitingTeam['recruitment'] } = {}): V1RecruitingTeam {
  return {
    id: 'team-a',
    teamId: 'team-a',
    name: '종점FS',
    sportName: '풋살',
    sport: { sportId: FUTSAL_ID, name: '풋살' },
    regionName: '서울 강서구',
    memberCount: 12,
    trustState: 'none',
    joinPolicy: 'approval_required',
    introductionPreview: '강서구 평일 풋살 팀이에요',
    recruitment: {
      positions: ['ala', 'pivo'],
      ageGroups: [],
      message: '평일 저녁에 같이 뛸 아라 구해요',
      startedAt: '2026-12-01T03:00:00.000Z',
      endsAt: '2026-12-30T03:00:00.000Z',
      myPositionMatch: true,
    },
    ...overrides,
  };
}

describe('모집 카드 모델', () => {
  it('내 주 포지션·종목을 전부 보내고, 생년월일로 나이대를 센다', () => {
    const profileSports = [
      { sportId: SOCCER_ID, sportName: '축구', levelId: null, levelName: null, primary: false, preferredPosition: 'FW' },
      { sportId: FUTSAL_ID, sportName: '풋살', levelId: null, levelName: null, primary: true, preferredPosition: 'ala' },
    ];
    expect(recruitingPreferences({ profileSports, birthDate: '19950101', gender: 'female', provinceId: SEOUL.id, now: NOW })).toEqual({
      preferPositions: 'FW,ala',
      preferSportIds: `${SOCCER_ID},${FUTSAL_ID}`,
      preferAgeGroup: '30s',
      preferGender: 'female',
      preferRegionId: SEOUL.id,
    });
    // 주 포지션을 안 정해도 종목은 보낸다 — 같은 종목의 포지션 무관 팀이 추천이 된다.
    expect(recruitingPreferences({ profileSports: [{ ...profileSports[1], preferredPosition: null }] }).preferSportIds).toBe(FUTSAL_ID);
    expect(recruitingPreferences({ profileSports: undefined })).toEqual({
      preferPositions: undefined,
      preferSportIds: undefined,
      preferAgeGroup: undefined,
      preferGender: undefined,
      preferRegionId: undefined,
    });
  });

  it('타일에 적을 값을 만든다 — 포지션은 전부, 비어 있으면 무관, 소개는 모집 설명만', () => {
    expect(toRecruitingCard(recruitingTeam(), SPORTS, NOW)).toEqual({
      id: 'team-a',
      name: '종점FS',
      logoUrl: null,
      sport: '풋살',
      region: '서울 강서구',
      myPosition: true,
      positionsLabel: '아라·피보',
      ageLabel: '무관',
      genderLabel: '무관',
      daysLeft: 23,
      message: '평일 저녁에 같이 뛸 아라 구해요',
    });
    const narrowed = recruitingTeam({ recruitment: { ...recruitingTeam().recruitment!, ageGroups: ['20s', '30s'], gender: 'female' } });
    expect(toRecruitingCard(narrowed, SPORTS, NOW)).toMatchObject({ ageLabel: '20~30대', genderLabel: '여성' });
    const bare = toRecruitingCard(recruitingTeam({
      recruitment: { positions: [], ageGroups: [], message: null, startedAt: '2026-11-10T03:00:00.000Z', endsAt: '2026-12-10T03:00:00.000Z', myPositionMatch: false },
    }), SPORTS, NOW);
    expect(bare).toMatchObject({ positionsLabel: '무관', message: '' });
    expect(toRecruitingCard(recruitingTeam({ recruitment: null }), SPORTS, NOW)).toBeNull();
  });

  it('팀 상세 띠는 구하는 포지션 이름·지원 수·나이대·한 줄 소개를 담는다', () => {
    const strip = buildTeamRecruitStrip(
      { sport: { sportId: FUTSAL_ID, name: '풋살' }, recruitment: { positions: ['ala', 'pivo'], ageGroups: ['20s', '30s'], message: ' 같이 뛰어요 ', startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z', applicantCount: 3 } },
      SPORTS,
    );
    expect(strip).toEqual({ positionLabels: ['아라', '피보'], applicantCount: 3, ageLabel: '20~30대', genderLabel: null, message: '같이 뛰어요' });
    // 지원 수를 모르는 옛 응답은 값 없이 둔다 — 화면은 그때 "N명 지원"을 쓰지 않는다.
    expect(buildTeamRecruitStrip({ sport: { sportId: FUTSAL_ID, name: '풋살' }, recruitment: { positions: [], ageGroups: [], message: null, startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z' } }, SPORTS))
      .toEqual({ positionLabels: [], applicantCount: undefined, ageLabel: null, genderLabel: null, message: '' });
    expect(buildTeamRecruitStrip({ sport: { sportId: FUTSAL_ID, name: '풋살' }, recruitment: { positions: [], ageGroups: [], gender: 'female', message: null, startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z' } }, SPORTS)?.genderLabel).toBe('여성');
    expect(buildTeamRecruitStrip({ sport: { sportId: FUTSAL_ID, name: '풋살' }, recruitment: null }, SPORTS)).toBeUndefined();
  });
});

describe('모집 카드 화면', () => {
  it('가로 줄은 머리 줄 수·전체 보기·추천 안내와 작은 타일을 그린다', () => {
    const card = toRecruitingCard(recruitingTeam({ recruitment: { ...recruitingTeam().recruitment!, ageGroups: ['20s', '30s'] } }), SPORTS, NOW)!;
    render(<TeamRecruitingStrip strip={{ total: 12, cards: [card], moreHref: '/teams?recruiting=1', recommendedFirst: true }} />);
    const section = screen.getByRole('region', { name: '팀원 모집 중 12' });
    expect(within(section).getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', '/teams?recruiting=1');
    expect(within(section).getByText('추천 팀부터 보여 줘요')).toBeInTheDocument();
    const teamLink = within(section).getByRole('link', { name: /종점FS/ });
    expect(teamLink).toHaveAttribute('href', '/teams/team-a');
    expect(teamLink).toHaveClass('tm-recruit-tile');
    expect(within(teamLink).getByText('추천')).toHaveClass('tm-badge-green');
    // 아래 세 줄 — 구하는 포지션은 줄이지 않고 전부 적는다.
    expect(teamLink).toHaveTextContent('풋살 · 서울 강서구');
    expect(teamLink).toHaveTextContent('포지션아라·피보나이20~30대성별무관');
    // 타일에는 팀장이 적은 모집 설명을 싣고, 마감이 넉넉하면(23일) D-N 은 달지 않는다.
    expect(within(teamLink).getByText('평일 저녁에 같이 뛸 아라 구해요')).toHaveClass('tm-recruit-tile-message');
    expect(teamLink).not.toHaveTextContent(/D-\d/);
    expect(teamLink).not.toHaveTextContent('일 남음');
  });

  it('가로 줄 타일은 모집 섹션과 1부터 센 순번을 클릭 라벨로 싣는다', () => {
    const base = toRecruitingCard(recruitingTeam(), SPORTS, NOW)!;
    const cards = [{ ...base, id: 'team-1', name: '첫째팀' }, { ...base, id: 'team-2', name: '둘째팀' }];
    render(<TeamRecruitingStrip strip={{ total: 2, cards, moreHref: '/teams?recruiting=1' }} />);

    const first = screen.getByRole('link', { name: /첫째팀/ });
    const second = screen.getByRole('link', { name: /둘째팀/ });
    expect(first).toHaveAttribute('data-ga', 'list_card');
    expect(first).toHaveAttribute('data-ga-section', 'recruiting');
    expect(first).toHaveAttribute('data-ga-position', '1');
    expect(second).toHaveAttribute('data-ga-position', '2');
  });

  it('가로 줄 타일은 마감이 7일 이하일 때만 D-N 을 달고, 화면 낭독기에는 남은 날로 읽힌다', () => {
    const base = toRecruitingCard(recruitingTeam(), SPORTS, NOW)!;
    const cards = [
      { ...base, id: 'team-7', name: '이레남음', daysLeft: 7, myPosition: false },
      { ...base, id: 'team-8', name: '여드레남음', daysLeft: 8, myPosition: false },
    ];
    render(<TeamRecruitingStrip strip={{ total: 2, cards, moreHref: '/teams?recruiting=1' }} />);
    const soon = screen.getByRole('link', { name: /이레남음/ });
    expect(within(soon).getByText('D-7')).toHaveAttribute('aria-hidden', 'true');
    expect(within(soon).getByText('마감 7일 남음')).toHaveClass('sr-only');
    expect(within(soon).getByText('D-7').parentElement).toHaveClass('tm-badge-orange');
    expect(within(soon).queryByText('추천')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /여드레남음/ })).not.toHaveTextContent(/D-\d/);
  });

  it('가로 줄 타일은 팀장이 적은 모집 설명만 보여 주고, 없으면 팀 소개로 채우지 않는다(로고 번짐 없음)', () => {
    const withMessage = toRecruitingCard(recruitingTeam({ id: 'team-msg', teamId: 'team-msg', name: '설명있음' }), SPORTS, NOW)!;
    const withoutMessage = toRecruitingCard(recruitingTeam({
      id: 'team-none', teamId: 'team-none', name: '설명없음',
      recruitment: { positions: ['ala'], ageGroups: [], message: '  ', startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z', myPositionMatch: false },
    }), SPORTS, NOW)!;
    expect(withoutMessage.message).toBe('');
    const { container } = render(<TeamRecruitingStrip strip={{ total: 2, cards: [withMessage, withoutMessage], moreHref: '/teams?recruiting=1' }} />);
    const shown = within(screen.getByRole('link', { name: /설명있음/ })).getByText('평일 저녁에 같이 뛸 아라 구해요');
    expect(shown).toHaveClass('tm-recruit-tile-message');
    const empty = screen.getByRole('link', { name: /설명없음/ });
    // 설명이 없어도 두 줄 자리는 남긴다(아래 줄 위치 고정).
    expect(empty.querySelector('.tm-recruit-tile-message')).toBeEmptyDOMElement();
    expect(empty).not.toHaveTextContent('강서구 평일 풋살 팀이에요');
    expect(container.querySelector('.tm-recruit-tile-wash')).toBeNull();
  });

  it('팀 상세 띠는 한 줄에 포지션과 지원 수를 보여 준다', () => {
    render(<TeamRecruitStrip strip={{ positionLabels: ['아라', '피보'], applicantCount: 2 }} />);
    const section = screen.getByRole('region', { name: '팀원 모집' });
    expect(section).toHaveTextContent('팀원 모집 중');
    expect(section).toHaveTextContent('아라·피보 · 2명 지원');
  });

  it('나이대는 포지션 뒤에 잇고, 한 줄 소개 전문은 그 아래 줄에 둔다', () => {
    render(<TeamRecruitStrip strip={{ positionLabels: ['아라'], applicantCount: 2, ageLabel: '20~30대', message: '주말 아침 강서구에서 같이 뛸 아라 한 분 구해요 초보도 환영이에요' }} />);
    const section = screen.getByRole('region', { name: '팀원 모집' });
    expect(section).toHaveTextContent('아라 · 20~30대 · 2명 지원');
    expect(within(section).getByText('주말 아침 강서구에서 같이 뛸 아라 한 분 구해요 초보도 환영이에요')).toHaveClass('tm-team-recruit-strip-message');
  });

  it('팀장·매니저 띠는 한 줄 링크라 누르면 가입 신청 관리로 간다', () => {
    render(<TeamRecruitStrip strip={{ positionLabels: ['아라'], applicantCount: 2, href: '/teams/team-a/members?tab=requests' }} />);
    const link = within(screen.getByRole('region', { name: '팀원 모집' })).getByRole('link', { name: '팀원 모집 중 · 아라 · 2명 지원 · 가입 신청 관리로 가기' });
    expect(link).toHaveAttribute('href', '/teams/team-a/members?tab=requests');
  });

  it('포지션 무관이고 지원이 없으면 그 말만 보인다', () => {
    render(<TeamRecruitStrip strip={{ positionLabels: [], applicantCount: 0 }} />);
    expect(screen.getByRole('region', { name: '팀원 모집' })).toHaveTextContent('팀원 모집 중포지션 무관');
  });
});
