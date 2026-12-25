import {
  advertisingBody,
  advertisingRecipientWhere,
  advertisingSendAllowedAt,
  advertisingTitle,
} from './advertising-message';

describe('advertising message rules', () => {
  it('prefixes "(광고) 팀밋 ·" exactly once, even when the author already typed it', () => {
    expect(advertisingTitle('겨울 풋살 리그 접수 시작')).toBe('(광고) 팀밋 · 겨울 풋살 리그 접수 시작');
    expect(advertisingTitle('(광고) 겨울 풋살 리그 접수 시작')).toBe('(광고) 팀밋 · 겨울 풋살 리그 접수 시작');
    expect(advertisingTitle('(광고) 팀밋 · 겨울 풋살 리그 접수 시작')).toBe('(광고) 팀밋 · 겨울 풋살 리그 접수 시작');
    expect(advertisingTitle('팀밋 · (광고) 겨울 풋살 리그 접수 시작')).toBe('(광고) 팀밋 · 겨울 풋살 리그 접수 시작');
    expect(advertisingTitle('(광고)(광고) 팀밋 · 팀밋 · 겨울 풋살 리그 접수 시작')).toBe('(광고) 팀밋 · 겨울 풋살 리그 접수 시작');
  });

  it('ends the body with the opt-out line exactly once', () => {
    expect(advertisingBody('12월 28일까지 신청할 수 있어요.')).toBe('12월 28일까지 신청할 수 있어요.\n수신거부: 내 정보 › 알림 설정');
    expect(advertisingBody('본문\n수신거부: 내 정보 › 알림 설정')).toBe('본문\n수신거부: 내 정보 › 알림 설정');
    expect(advertisingBody('  ')).toBe('수신거부: 내 정보 › 알림 설정');
  });

  it('targets only active accounts whose consent was recorded, not a bare flag', () => {
    expect(advertisingRecipientWhere()).toEqual({
      accountStatus: 'active',
      deletedAt: null,
      notificationPreference: { is: { marketingEnabled: true, marketingConsentedAt: { not: null } } },
    });
  });

  it('blocks 21:00–09:00 KST on both edges', () => {
    expect(advertisingSendAllowedAt(new Date('2026-12-19T11:59:00Z'))).toBe(true); // 20:59 KST
    expect(advertisingSendAllowedAt(new Date('2026-12-19T12:00:00Z'))).toBe(false); // 21:00 KST
    expect(advertisingSendAllowedAt(new Date('2026-12-19T23:59:00Z'))).toBe(false); // 08:59 KST
    expect(advertisingSendAllowedAt(new Date('2026-12-20T00:00:00Z'))).toBe(true); // 09:00 KST
  });
});
