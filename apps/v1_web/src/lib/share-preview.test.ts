import { describe, expect, it } from 'vitest';
import {
  buildTeamInviteMetadata,
  buildTeamScheduleMetadata,
  buildTeamScheduleShare,
  teamShareImage,
  type TeamScheduleShareInput,
} from './share-preview';

const schedule: TeamScheduleShareInput = {
  title: '토요 정기 훈련',
  type: 'TRAINING',
  startAt: '2026-12-26T09:00:00.000Z', // 12/26 18:00 KST
  visibility: 'PUBLIC',
  state: 'SCHEDULED',
};

describe('buildTeamScheduleShare', () => {
  it('공개 일정은 제목·KST 일시·장소·팀 이름을 낸다', () => {
    expect(buildTeamScheduleShare({ name: '한강 FC' }, schedule, '상암 보조구장')).toEqual({
      title: '토요 정기 훈련 · 한강 FC',
      description: '12월 26일 (토) 18:00 · 상암 보조구장 · 한강 FC 훈련 일정',
    });
  });

  it('장소를 모르면 그 조각만 빠진다', () => {
    expect(buildTeamScheduleShare({ name: '한강 FC' }, schedule)?.description).toBe('12월 26일 (토) 18:00 · 한강 FC 훈련 일정');
  });

  it('KST 자정 경계: 00:00 은 다음 날, 직전 1분은 같은 날 23:59', () => {
    const at = (startAt: string) => buildTeamScheduleShare({ name: '한강 FC' }, { ...schedule, startAt })?.description;
    expect(at('2026-12-26T15:00:00.000Z')).toMatch(/^12월 27일 \(일\) 00:00 /);
    expect(at('2026-12-26T14:59:00.000Z')).toMatch(/^12월 26일 \(토\) 23:59 /);
  });

  it('경기·행사 유형 이름과 종료 표시를 쓴다', () => {
    expect(buildTeamScheduleShare({ name: '한강 FC' }, { ...schedule, type: 'MATCH' })?.description).toContain('한강 FC 경기 일정');
    expect(buildTeamScheduleShare({ name: '한강 FC' }, { ...schedule, type: 'EVENT', state: 'COMPLETED' })?.description).toMatch(/한강 FC 행사 일정 · 종료$/);
  });

  it('제목·팀 이름·장소의 전화번호는 가린다', () => {
    const share = buildTeamScheduleShare({ name: '한강 FC' }, { ...schedule, title: '문의 010-1234-5678' }, '구장 010-9999-8888');
    expect(JSON.stringify(share)).not.toMatch(/1234-5678|9999-8888/);
  });

  it.each(['TEAM', 'MEMBERS', 'PRIVATE'] as const)('%s 일정은 만들지 않는다', (visibility) => {
    expect(buildTeamScheduleShare({ name: '한강 FC' }, { ...schedule, visibility })).toBeNull();
  });

  it('취소된 일정과 조회 실패(null)는 만들지 않는다', () => {
    expect(buildTeamScheduleShare({ name: '한강 FC' }, { ...schedule, state: 'CANCELLED' })).toBeNull();
    expect(buildTeamScheduleShare({ name: '한강 FC' }, null)).toBeNull();
  });
});

describe('buildTeamScheduleMetadata', () => {
  const base = { teamId: 'team-1', scheduleId: 'sch-1', team: { name: '한강 FC' } };

  it('공개 일정: 제목·설명이 og·twitter 에 모두 실리고 색인을 허용한다', () => {
    const meta = buildTeamScheduleMetadata({ ...base, schedule, placeName: '상암 보조구장' });

    expect(meta.title).toBe('토요 정기 훈련 · 한강 FC');
    expect(meta.description).toBe('12월 26일 (토) 18:00 · 상암 보조구장 · 한강 FC 훈련 일정');
    expect(meta.openGraph?.description).toBe(meta.description);
    expect(meta.twitter?.description).toBe(meta.description);
    expect(meta.openGraph?.url).toBe('/teams/team-1/schedules/sch-1');
    expect(meta.robots).toMatchObject({ index: true });
  });

  it.each([
    ['팀 내 공개', { ...schedule, visibility: 'MEMBERS' as const }],
    ['비공개', { ...schedule, visibility: 'PRIVATE' as const }],
    ['취소', { ...schedule, state: 'CANCELLED' as const }],
    ['조회 실패·없음', null],
  ])('%s 일정은 제목·일시·장소 없이 팀 일반 미리보기로 떨어지고 색인하지 않는다', (_label, input) => {
    const meta = buildTeamScheduleMetadata({ ...base, schedule: input, placeName: '상암 보조구장' });

    expect(meta.title).toBe('한강 FC 일정');
    expect(meta.description).toBe('한강 FC의 공개된 훈련·경기·행사 일정을 한눈에 확인하세요.');
    expect(JSON.stringify(meta)).not.toMatch(/토요 정기 훈련|상암|18:00/);
    expect(meta.robots).toMatchObject({ index: false });
  });

  it('팀 커버가 있으면 커버를 큰 카드로, 없으면 로고를 작은 카드로 쓴다', () => {
    const withCover = buildTeamScheduleMetadata({ ...base, team: { name: '한강 FC', coverImageUrl: '/uploads/cover.png', logoUrl: '/uploads/logo.png' }, schedule });
    expect(withCover.twitter).toMatchObject({ card: 'summary_large_image' });

    const withLogo = buildTeamScheduleMetadata({ ...base, team: { name: '한강 FC', logoUrl: '/uploads/logo.png' }, schedule });
    expect(withLogo.twitter).toMatchObject({ card: 'summary' });
  });
});

describe('teamShareImage', () => {
  it('저장된 로고가 없으면 팀 id 로 고른 기본 로고를 쓴다', () => {
    const a = teamShareImage({ teamId: 'team-a' });
    expect(a.image).toBeTruthy();
    expect(a.squareImage).toBe(true);
    expect(teamShareImage({ teamId: 'team-a' }).image).toBe(a.image);
  });

  it('커버가 로고보다 먼저고 그때는 정사각 카드가 아니다', () => {
    expect(teamShareImage({ teamId: 't', logoUrl: '/l.png', coverImageUrl: '/c.png' })).toEqual({ image: '/c.png', squareImage: false });
  });
});

describe('buildTeamInviteMetadata', () => {
  const invite = { teamId: 'team-1', teamName: '한강 FC', sportName: '풋살', regionName: '서울 송파구', logoUrl: '/uploads/logo.png', memberCount: 12 };

  it('제목은 「<팀 이름> 팀 초대」, 설명은 종목·지역·멤버 수와 링크가 하는 일이다', () => {
    const meta = buildTeamInviteMetadata(invite);

    expect(meta.title).toBe('한강 FC 팀 초대');
    expect(meta.description).toBe('풋살 · 서울 송파구 · 멤버 12명. 초대 링크로 가입 신청을 보내면 팀장·매니저가 확인하고 승인해요.');
    expect(meta.twitter).toMatchObject({ card: 'summary' });
  });

  // 스크랩 캐시(카카오톡 본문 약 1시간·이미지 약 100일)·페이스북·검색엔진은 og:url·canonical 을 그대로 쥔다.
  // 이 두 필드가 없어야 플랫폼이 공유된 주소 자체를 쓰고, 링크를 회수한 뒤 토큰이 남지 않는다.
  it('주소가 곧 토큰이라 색인하지 않고 og:url·canonical 도 내지 않는다', () => {
    for (const meta of [buildTeamInviteMetadata(invite), buildTeamInviteMetadata(null)]) {
      expect(meta.robots).toMatchObject({ index: false, follow: false });
      expect(meta.alternates?.canonical).toBeUndefined();
      expect(meta.openGraph).toBeDefined();
      expect(meta.openGraph).not.toHaveProperty('url');
      expect(meta.twitter).not.toHaveProperty('url');
    }
  });

  it('이름이 이미 「팀」으로 끝나면 팀을 두 번 쓰지 않는다', () => {
    expect(buildTeamInviteMetadata({ ...invite, teamName: '레드팀' }).title).toBe('레드팀 초대');
  });

  it('멤버 수를 모르면 그 조각만 빠지고, 종목·지역도 없으면 팀 호칭으로 시작한다', () => {
    expect(buildTeamInviteMetadata({ ...invite, memberCount: null }).description).toMatch(/^풋살 · 서울 송파구\. /);
    expect(buildTeamInviteMetadata({ teamId: 'team-1', teamName: '한강 FC' }).description).toMatch(/^한강 FC 팀에서 초대했어요\. /);
  });

  it('팀 이름의 전화번호는 가린다', () => {
    const meta = buildTeamInviteMetadata({ ...invite, teamName: '010-1234-5678 FC' });
    expect(JSON.stringify(meta)).not.toMatch(/1234-5678/);
  });

  it('링크가 없거나 죽었으면(null) 팀 이름·이미지 없이 일반 문구만 낸다', () => {
    const meta = buildTeamInviteMetadata(null);

    expect(meta.title).toBe('팀 초대');
    expect(meta.description).toBe('팀밋에서 받은 팀 초대 링크예요. 링크를 열어 확인해 보세요.');
    expect(JSON.stringify(meta)).not.toMatch(/한강|uploads|만료|expired link/);
    expect(meta.robots).toMatchObject({ index: false });
  });
});
