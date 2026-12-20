import { officialResultNoticeBody } from './official-result-notice';

describe('officialResultNoticeBody', () => {
  const base = { label: '가을 리그 1주차', homeName: '마포 FC', awayName: '합정 유나이티드' };

  it('목업 문구 그대로 — 승리 + 출전자 개인 기록', () => {
    expect(officialResultNoticeBody({ ...base, score: { home: 2, away: 1 }, side: 'HOME', record: { goals: 1, assists: 0 } })).toBe(
      '승리 · 마포 FC 2 : 1 합정 유나이티드. 내 기록 1골이에요. (가을 리그 1주차)',
    );
  });

  it('승패는 받는 사람 팀 기준이다 — 같은 경기가 원정팀에게는 패배다', () => {
    expect(officialResultNoticeBody({ ...base, score: { home: 2, away: 1 }, side: 'AWAY', record: null })).toBe(
      '패배 · 마포 FC 2 : 1 합정 유나이티드. (가을 리그 1주차)',
    );
  });

  it('무승부, 그리고 골·도움이 없는 출전자는 개인 기록 문장을 붙이지 않는다', () => {
    expect(officialResultNoticeBody({ ...base, score: { home: 1, away: 1 }, side: 'HOME', record: { goals: 0, assists: 0 } })).toBe(
      '무승부 · 마포 FC 1 : 1 합정 유나이티드. (가을 리그 1주차)',
    );
  });

  it('몰수 결과는 승패 라벨을 몰수승·몰수패로 바꾼다 — 3 : 0 이 실제 경기 결과처럼 읽히지 않게', () => {
    const forfeit = { ...base, score: { home: 0, away: 3 }, record: null, isForfeit: true };
    expect(officialResultNoticeBody({ ...forfeit, side: 'HOME' })).toBe('몰수패 · 마포 FC 0 : 3 합정 유나이티드. (가을 리그 1주차)');
    expect(officialResultNoticeBody({ ...forfeit, side: 'AWAY' })).toBe('몰수승 · 마포 FC 0 : 3 합정 유나이티드. (가을 리그 1주차)');
    expect(officialResultNoticeBody({ ...forfeit, side: 'AWAY', isForfeit: false })).toMatch(/^승리 · /);
  });

  it('골과 도움을 함께, 도움만 있으면 도움만 쓴다', () => {
    expect(officialResultNoticeBody({ ...base, score: { home: 0, away: 3 }, side: 'AWAY', record: { goals: 2, assists: 1 } })).toBe(
      '승리 · 마포 FC 0 : 3 합정 유나이티드. 내 기록 2골 1도움이에요. (가을 리그 1주차)',
    );
    expect(officialResultNoticeBody({ ...base, score: { home: 0, away: 3 }, side: 'AWAY', record: { goals: 0, assists: 2 } })).toBe(
      '승리 · 마포 FC 0 : 3 합정 유나이티드. 내 기록 2도움이에요. (가을 리그 1주차)',
    );
  });

  it('정규시간 무승부를 승부차기로 가르면 승부차기 점수와 그 결과의 승패를 쓴다', () => {
    const score = { home: 1, away: 1, penalties: { home: 3, away: 4 } };
    expect(officialResultNoticeBody({ ...base, label: '가을 대회 · 결승', score, side: 'HOME', record: null })).toBe(
      '패배 · 마포 FC 1 : 1 합정 유나이티드 (승부차기 3 : 4). (가을 대회 · 결승)',
    );
    expect(officialResultNoticeBody({ ...base, label: '가을 대회 · 결승', score, side: 'AWAY', record: null })).toMatch(/^승리 · /);
  });

  // 알림함 카드는 2줄, 푸시는 잠금화면에서 앞부분만 보인다 — 긴 경기명이 결과를 밀어내면 안 된다.
  it('긴 경기명이 붙어도 승패·점수·내 기록이 경기명보다 앞에 온다', () => {
    const label = '(테스트) 2026 전국 생활체육 풋살 챔피언십 · 3위 리그 · 조별리그 4라운드';
    const body = officialResultNoticeBody({
      ...base,
      label,
      score: { home: 1, away: 2 },
      side: 'HOME',
      record: { goals: 1, assists: 0 },
    });

    expect(body.indexOf('패배')).toBe(0);
    expect(body.indexOf('내 기록 1골이에요')).toBeLessThan(body.indexOf(label));
    // 2줄로 잘려도 보이는 앞 50자 안에 승패·점수·내 기록이 모두 들어 있다.
    const visible = body.slice(0, 50);
    expect(visible).toContain('패배 · 마포 FC 1 : 2 합정 유나이티드');
    expect(visible).toContain('내 기록 1골이에요');
  });
});
