import { parseShareCard, shareNotificationText, snapshotShareCardView, teamMatchShareRoute, UNREADABLE_SHARE_BODY, visibleMessageText } from './share-card.snapshot';
import type { StoredShareCard } from './share-card.types';

const v2: StoredShareCard = {
  v: 2, kind: 'team', targetId: 't1', route: '/teams/t1', title: '번개 FC', startAt: null, place: null, sub: '송파구', sportCode: 'futsal',
  imageUrl: '/uploads/logo.webp', avatar: true, source: 'link',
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
  ])('%s 는 카드 없이(null) 내보낸다', (_label, value) => {
    expect(parseShareCard(value as never)).toBeNull();
  });
});

describe('snapshotShareCardView — 소켓·POST 응답의 방 기준 카드', () => {
  it('읽을 때 덧입히는 값(live·viewer)이 없고 연락처는 가린다', () => {
    const view = snapshotShareCardView({ ...v2, title: '문의 010-1234-5678', place: '잠실 02-123-4567', sub: '연락 010-9999-8888' });

    expect(view).toMatchObject({
      title: '문의 ***-****-****', place: '잠실 ***-****-****', sub: '연락 ***-****-****', live: null, viewer: null, rsvp: null,
      source: 'link', sport: { code: 'futsal' }, image: { url: '/uploads/logo.webp', shape: 'avatar' },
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
