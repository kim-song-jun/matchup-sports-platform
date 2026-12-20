import { internalImageUrl, isSameOriginPath, parseShareCard, shareNotificationText, snapshotShareCardView, teamMatchShareRoute, UNREADABLE_SHARE_BODY, visibleMessageText } from './share-card.snapshot';
import type { StoredShareCard } from './share-card.types';

const v2: StoredShareCard = {
  v: 2, kind: 'team', targetId: 't1', route: '/teams/t1', title: '번개 FC', startAt: null, place: null, sub: '송파구', sportCode: 'futsal',
  imageUrl: '/uploads/logo.webp', avatar: true, source: 'pick',
};

describe('parseShareCard', () => {
  it('v 가 없는 옛 행은 v2 모양으로 끌어올리고 새 칸은 기본값이다', () => {
    expect(parseShareCard({ kind: 'match', targetId: 'm', title: 't', route: '/matches/m' })).toEqual({
      v: 2, kind: 'match', targetId: 'm', route: '/matches/m', title: 't', startAt: null, place: null, sub: null, sportCode: null, imageUrl: null, avatar: false, source: 'pick',
    });
  });

  it('v2 행은 모든 칸을 그대로 읽는다', () => {
    expect(parseShareCard({ ...v2 })).toEqual(v2);
  });

  it.each([
    ['객체가 아님', null],
    ['배열', []],
    ['알 수 없는 종류', { kind: 'nope', targetId: 'm', title: 't', route: '/matches/m' }],
    ['경로가 절대 주소', { kind: 'match', targetId: 'm', title: 't', route: 'https://evil.example' }],
    ['경로가 프로토콜 상대 주소', { kind: 'match', targetId: 'm', title: 't', route: '//evil.example/x' }],
    ['제목이 없음', { kind: 'match', targetId: 'm', route: '/matches/m' }],
    ['다음 버전', { v: 3, kind: 'match', targetId: 'm', title: 't', route: '/matches/m' }],
    ['같은 출처가 아닌 이미지', { v: 2, kind: 'match', targetId: 'm', title: 't', route: '/matches/m', imageUrl: 'https://evil.example/x.png' }],
    ['백슬래시로 시작하는 경로', { kind: 'match', targetId: 'm', title: 't', route: '/\\evil.example/x' }],
    ['탭이 낀 경로', { kind: 'match', targetId: 'm', title: 't', route: '/\t/evil.example/x' }],
    ['공백이 든 경로', { kind: 'match', targetId: 'm', title: 't', route: '/matches/m x' }],
    ['백슬래시로 시작하는 이미지', { v: 2, kind: 'match', targetId: 'm', title: 't', route: '/matches/m', imageUrl: '/\\evil.example/x.png' }],
    ['탭이 낀 이미지', { v: 2, kind: 'match', targetId: 'm', title: 't', route: '/matches/m', imageUrl: '/\t/evil.example/x.png' }],
    ['프로토콜 상대 이미지', { v: 2, kind: 'match', targetId: 'm', title: 't', route: '/matches/m', imageUrl: '//evil.example/x.png' }],
    ['업로드 밖의 같은 출처 이미지', { v: 2, kind: 'match', targetId: 'm', title: 't', route: '/matches/m', imageUrl: '/api/v1/auth/logout' }],
  ])('%s 는 카드 없이(null) 내보낸다', (_label, value) => {
    expect(parseShareCard(value as never)).toBeNull();
  });

  it('같은 출처 경로와 업로드 이미지는 통과한다 — 거부 쪽의 대조군', () => {
    expect(parseShareCard({ kind: 'match', targetId: 'm', title: 't', route: '/matches/m?from=chat', imageUrl: '/uploads/a.png' })).toMatchObject({ route: '/matches/m?from=chat', imageUrl: '/uploads/a.png' });
  });
});

describe('isSameOriginPath', () => {
  it.each(['/matches/x', '/teams/t1/schedules/s1', '/league-matches/l/fixtures/m', '/a?b=1#c'])('%s 는 같은 출처 경로다', (value) => {
    expect(isSameOriginPath(value)).toBe(true);
  });

  it.each([
    ['빈 문자열', ''],
    ['상대 경로', 'matches/x'],
    ['프로토콜 상대 주소', '//evil.example/x'],
    ['백슬래시로 시작', '/\\evil.example/x'],
    ['경로 안의 백슬래시', '/a\\b'],
    ['탭', '/\t/evil.example/x'],
    ['줄바꿈', '/a\nb'],
    ['널 문자', '/a\u0000b'],
    ['공백', '/a b'],
    ['넓은 공백', '/a\u00a0b'],
    ['절대 주소', 'https://evil.example/x'],
    ['javascript 주소', 'javascript:alert(1)'],
  ])('%s 는 거부한다', (_label, value) => {
    expect(isSameOriginPath(value)).toBe(false);
  });
});

describe('internalImageUrl', () => {
  it.each(['/uploads/a.png', '/uploads/teams/로고-1.webp'])('%s 는 싣는다', (value) => {
    expect(internalImageUrl(value)).toBe(value);
  });

  it.each([
    ['null', null],
    ['빈 문자열', ''],
    ['https 주소', 'https://evil.example/x.png'],
    ['프로토콜 상대 주소', '//evil.example/x.png'],
    ['백슬래시로 시작', '/\\evil.example/x.png'],
    ['탭이 낀 경로', '/\t/evil.example/x.png'],
    ['업로드 밖의 같은 출처 경로', '/api/v1/auth/logout'],
    ['업로드 상위로 나가는 경로', '/uploads/../secret.png'],
    ['비공개 업로드', '/uploads/.private/chat.png'],
  ])('%s 는 싣지 않는다', (_label, value) => {
    expect(internalImageUrl(value)).toBeNull();
  });
});

describe('snapshotShareCardView — 소켓·POST 응답의 방 기준 카드', () => {
  it('읽을 때 덧입히는 값(live·viewer)이 없고 연락처는 가린다', () => {
    const view = snapshotShareCardView({ ...v2, title: '문의 010-1234-5678', place: '잠실 02-123-4567', sub: '연락 010-9999-8888' });

    expect(view).toMatchObject({
      title: '문의 ***-****-****', place: '잠실 ***-****-****', sub: '연락 ***-****-****', live: null, viewer: null, rsvp: null,
      source: 'pick', sport: { code: 'futsal' }, image: { url: '/uploads/logo.webp', shape: 'avatar' },
    });
  });

  it('이미지·종목이 없으면 null 이다', () => {
    expect(snapshotShareCardView({ ...v2, imageUrl: null, sportCode: null })).toMatchObject({ image: null, sport: null });
  });
});

describe('visibleMessageText · shareNotificationText', () => {
  it('공유가 아니면 저장된 본문을, 공유인데 카드를 못 읽으면 일반 문구를, 읽으면 카드 제목을 쓴다', () => {
    expect(visibleMessageText('text', null, '안녕')).toBe('안녕');
    expect(visibleMessageText('share', null, '[일정] 원문 제목 010-1234-5678')).toBe(UNREADABLE_SHARE_BODY);
    expect(visibleMessageText('share', { kind: 'team_match', title: '일요일 친선' }, '[팀매치] 원문')).toBe('[팀매치] 일요일 친선');
  });

  it('팀 일정 알림에는 제목이 없고 나머지는 제목을 싣되 120자를 넘기지 않는다', () => {
    expect(shareNotificationText({ kind: 'team_schedule', title: '비공개 훈련' })).toBe('일정을 공유했어요');
    expect(shareNotificationText({ kind: 'team', title: '번개 FC' })).toBe('팀을 공유했어요 · 번개 FC');
    expect(shareNotificationText({ kind: 'team_match', title: '가'.repeat(200) })).toHaveLength(120);
  });
});

describe('teamMatchShareRoute', () => {
  it('리그 → 리그 경기, 대회 → 대회 경기, 그 밖 → 팀 매치. 리그 대진은 tournamentId 도 채워져 리그를 먼저 본다', () => {
    expect(teamMatchShareRoute({ id: 'x', leagueId: 'l', tournamentId: 'l' })).toBe('/league-matches/l/fixtures/x');
    expect(teamMatchShareRoute({ id: 'x', leagueId: null, tournamentId: 'c' })).toBe('/tournaments/c/matches/x');
    expect(teamMatchShareRoute({ id: 'x', leagueId: null, tournamentId: null })).toBe('/team-matches/x');
  });
});
