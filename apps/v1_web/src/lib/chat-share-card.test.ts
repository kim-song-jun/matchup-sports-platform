import { describe, expect, it } from 'vitest';
import { chatShareCardFixture, chatShareRoomSnapshot, chatShareRsvpFixture, legacyChatShareCardFixture, unavailableChatShareCardFixture } from '@/test/msw/chat-share-cards';
import type { V1ChatShareCard, V1ChatShareKind, V1ChatShareLiveState, V1ChatShareViewerCode } from '@/types/api';
import { isAddressOnlyText, isChatShareKind, toChatShareCardModel } from './chat-share-card';

// 2026-12-21 12:00 KST.
const NOW = new Date('2026-12-21T03:00:00.000Z');
const KINDS: V1ChatShareKind[] = ['team_schedule', 'match', 'team_match', 'team', 'team_invite', 'tournament', 'fixture', 'player_card'];
const COLLAPSED_STATES: V1ChatShareLiveState[] = ['closed', 'cancelled', 'expired', 'revoked', 'unavailable'];
const VIEWER_CODES: V1ChatShareViewerCode[] = ['host', 'participant', 'requested', 'approved', 'rejected', 'team_member', 'team_operator'];

const model = (card: V1ChatShareCard) => toChatShareCardModel(card, NOW);

describe('toChatShareCardModel — 펼친 카드', () => {
  it.each([
    ['team_schedule', '팀 일정 공유', '일정 보기', '예정', '/teams/team-1/schedules/schedule-1'],
    ['match', '매치 공유', '신청하러 가기', '모집 중', '/matches/match-1'],
    ['team_match', '팀 매치 공유', '신청하러 가기', '상대 모집 중', '/team-matches/team-match-1'],
    ['team', '팀 공유', '가입 신청하러 가기', '팀원 모집 중', '/teams/team-1'],
  ] as const)('%s: 종류 이름·상태 칩·버튼·경로가 서버 값 그대로 나온다', (kind, kindLabel, cta, chipLabel, href) => {
    const m = model(chatShareCardFixture(kind, 'open'));

    expect(m.kindLabel).toBe(kindLabel);
    expect(m.chip?.label).toBe(chipLabel);
    expect(m.cta).toBe(cta);
    expect(m.href).toBe(href);
    expect(m.collapsed).toBeNull();
    expect(m.linkLabel).toBe(`${cta}, ${m.title}`);
  });

  it('상태는 글자와 모양(색 말고)으로 갈린다 — 같은 파랑이라도 라벨이 다르다', () => {
    const chip = (state: V1ChatShareLiveState) => model(chatShareCardFixture('match', state)).chip;

    expect(chip('open')).toMatchObject({ label: '모집 중', tone: 'blue', icon: 'live' });
    expect(chip('closing_soon')).toMatchObject({ label: '마감 임박', tone: 'orange', icon: 'clock' });
    expect(chip('matched')).toMatchObject({ label: '상대 확정', tone: 'green', icon: 'check' });
    expect(chip('live')).toMatchObject({ tone: 'blue', icon: 'live' });
    expect(chip('ended')).toMatchObject({ tone: 'grey', icon: 'check' });
    expect(chip('scheduled')).toMatchObject({ label: '진행 확정', tone: 'grey' });
  });

  it('팀은 모집 중일 때만 상태를 말하고, 해체된 팀은 그렇게 쓴다', () => {
    expect(model(chatShareCardFixture('team', 'open', { live: { recruitment: null } })).chip).toBeNull();
    expect(model(chatShareCardFixture('team', 'open')).chip?.label).toBe('팀원 모집 중');
    expect(model(chatShareCardFixture('team', 'dissolved')).chip).toMatchObject({ label: '해체된 팀', icon: 'cancel' });
  });

  it('인원: 목표가 없는 팀(total null)은 현재 인원만, 있으면 현재/목표', () => {
    const facts = (card: V1ChatShareCard) => model(card).facts.map((fact) => fact.text);

    expect(facts(chatShareCardFixture('team', 'open', { live: { capacity: { filled: 14, total: null } } }))).toContain('팀원 14명');
    expect(facts(chatShareCardFixture('team', 'open'))).toContain('팀원 14/20명');
    expect(facts(chatShareCardFixture('match', 'open'))).toContain('6/10명 참가');
    expect(facts(chatShareCardFixture('match', 'open', { live: { capacity: { filled: 3, total: null } } }))).toContain('3명 참가');
    expect(facts(chatShareCardFixture('team_schedule', 'open')).some((text) => text.includes('명'))).toBe(false);
  });

  it('일시·장소·보조 줄을 차례로 싣고, 없는 값은 줄을 만들지 않는다', () => {
    const m = model(chatShareCardFixture('match', 'open', { place: null, sub: null }));

    expect(m.facts.map((fact) => fact.icon)).toEqual(['when', 'people']);
    expect(m.facts[0].text).toMatch(/^12\/27 \(.\) 10:00$/);
    expect(m.summary).toBe(m.facts[0].text);
  });

  it('모집 조건은 칩으로, 6개를 넘으면 접어서 +N 으로 보인다', () => {
    const recruitment = { positions: ['골키퍼', '수비수', '미드필더', '공격수'], ageGroups: ['10대', '20대', '30대', '40대'], message: '같이 뛰어요', endsAt: '2027-01-10T14:59:59.000Z' };
    const m = model(chatShareCardFixture('team', 'open', { live: { recruitment } }));

    expect(m.tags).toEqual(['골키퍼', '수비수', '미드필더', '공격수', '10대', '+3']);
    expect(m.quote).toBe('같이 뛰어요');
    expect(model(chatShareCardFixture('match', 'open')).tags).toEqual([]);
    // 성별은 접히지 않는다.
    expect(model(chatShareCardFixture('team', 'open', { live: { recruitment: { ...recruitment, gender: 'female' } } })).tags).toEqual(['골키퍼', '수비수', '미드필더', '공격수', '+4', '여성']);
  });

  it('용병 모집은 자리 수와 마감일을, 찼거나 닫히면 그 사실을 한 줄로 말한다', () => {
    const guest = (state: 'OPEN' | 'CLOSED' | 'FILLED') =>
      model(chatShareCardFixture('team_schedule', 'open', { live: { guest: { state, slots: 2, closesAt: '2026-12-24T14:59:59.000Z' } } })).facts.find((fact) => fact.icon === 'guest')?.text;

    expect(guest('OPEN')).toBe('용병 2자리 · 12/24 마감');
    expect(guest('FILLED')).toBe('용병 모집이 찼어요');
    expect(guest('CLOSED')).toBe('용병 모집이 닫혔어요');
  });

  it('보는 사람의 관계는 칩 글자로, 이미 관계가 있으면 신청 버튼 대신 자세히 보기', () => {
    const host = model(chatShareCardFixture('match', 'open', { viewer: { code: 'host' } }));
    const member = model(chatShareCardFixture('team', 'open', { viewer: { code: 'team_member' } }));

    expect(host.viewer).toBe('내가 연 매치');
    expect(host.cta).toBe('자세히 보기');
    expect(member.viewer).toBe('내 팀');
    expect(member.cta).toBe('팀 보기');
    expect(model(chatShareCardFixture('match', 'open')).viewer).toBeNull();
  });

  describe.each([
    ['match', '신청하러 가기', '자세히 보기'],
    ['team_match', '신청하러 가기', '자세히 보기'],
    ['team', '가입 신청하러 가기', '팀 보기'],
  ] as const)('%s 의 버튼은 보는 사람의 관계에 따라 갈린다', (kind, applyCta, otherCta) => {
    it.each(['open', 'closing_soon'] as const)('관계가 없으면 %s 에서 신청 버튼', (state) => {
      expect(model(chatShareCardFixture(kind, state, { viewer: null })).cta).toBe(applyCta);
    });

    it.each(VIEWER_CODES.flatMap((code) => (['open', 'closing_soon'] as const).map((state) => [code, state] as const)))(
      '관계(%s)가 이미 있으면 %s 여도 신청 버튼을 권하지 않는다',
      (code, state) => {
        expect(model(chatShareCardFixture(kind, state, { viewer: { code } })).cta).toBe(otherCta);
      },
    );
  });

  it('신청이 끝난 매치는 모집 중이라도 신청하러 가기를 권하지 않는다', () => {
    expect(model(chatShareCardFixture('match', 'matched')).cta).toBe('자세히 보기');
    expect(model(chatShareCardFixture('team_match', 'matched')).cta).toBe('자세히 보기');
    expect(model(chatShareCardFixture('team', 'open', { live: { recruitment: null } })).cta).toBe('팀 보기');
  });
});

describe('toChatShareCardModel — 마감 안내', () => {
  const withDeadline = (kind: V1ChatShareKind, deadlineAt: string | null, state: V1ChatShareLiveState = 'open') =>
    model(chatShareCardFixture(kind, state, { live: { deadlineAt } })).deadline;

  it('한국 날짜 기준으로 오늘이면 오늘 마감, 2주 안이면 D-n, 그 뒤면 날짜', () => {
    expect(withDeadline('match', '2026-12-21T14:59:59.000Z')).toBe('오늘 마감');
    expect(withDeadline('match', '2026-12-22T14:59:59.000Z')).toBe('신청 마감 D-1');
    expect(withDeadline('team_match', '2026-12-26T14:59:59.000Z')).toBe('신청 마감 D-5');
    expect(withDeadline('team', '2027-01-10T14:59:59.000Z')).toBe('모집 마감 1/10');
    expect(withDeadline('team_schedule', '2026-12-24T14:59:59.000Z', 'scheduled')).toBe('응답 마감 D-3');
  });

  it('자정을 넘기면 1시간 뒤여도 내일이다 — 시각 차이가 아니라 한국 달력 날짜 차이로 센다', () => {
    const lateEvening = new Date('2026-12-21T14:00:00.000Z'); // 23:00 KST
    const card = chatShareCardFixture('match', 'open', { live: { deadlineAt: '2026-12-21T15:30:00.000Z' } }); // 00:30 KST next day

    expect(toChatShareCardModel(card, lateEvening).deadline).toBe('신청 마감 D-1');
  });

  it('이미 지났거나 마감 의미가 없는 상태에서는 보이지 않는다', () => {
    expect(withDeadline('match', '2026-12-21T02:00:00.000Z')).toBeNull();
    expect(withDeadline('match', null)).toBeNull();
    expect(withDeadline('match', '2026-12-26T14:59:59.000Z', 'matched')).toBeNull();
    expect(withDeadline('match', '2026-12-26T14:59:59.000Z', 'ended')).toBeNull();
  });
});

describe('toChatShareCardModel — 한 줄로 접힘', () => {
  it.each([
    ['match', 'closed', '마감된 매치예요'],
    ['match', 'cancelled', '취소된 매치예요'],
    ['team_match', 'expired', '만료된 팀 매치예요'],
    ['team_schedule', 'revoked', '회수된 일정이에요'],
    ['team', 'unavailable', '볼 수 없는 팀이에요'],
  ] as const)('%s %s → "%s"', (kind, state, lead) => {
    const m = model(chatShareCardFixture(kind, state));

    expect(m.collapsed).toMatchObject({ state, lead });
    expect(m.chip).toBeNull();
    expect(m.deadline).toBeNull();
  });

  it.each(KINDS)('%s: 접힌 상태 다섯 개 모두 한 줄이고, 접히지 않은 상태는 한 줄이 아니다', (kind) => {
    for (const state of COLLAPSED_STATES) expect(model(chatShareCardFixture(kind, state)).collapsed?.state).toBe(state);
    for (const state of ['open', 'closing_soon', 'matched', 'live', 'ended', 'scheduled', 'dissolved'] as const) {
      expect(model(chatShareCardFixture(kind, state)).collapsed).toBeNull();
    }
  });

  it('서버가 collapsed 로 내려야 접힌다 — 상태 이름만으로 접지 않는다', () => {
    expect(model(chatShareCardFixture('match', 'cancelled', { live: { collapsed: false } })).collapsed).toBeNull();
  });

  it('보이지 않는 카드는 일반 제목을 되풀이하지 않고, 종류별 목록으로 연결된다', () => {
    const m = model(unavailableChatShareCardFixture('match'));

    expect(m.collapsed).toEqual({ state: 'unavailable', lead: '볼 수 없는 매치예요', title: null });
    expect(m.href).toBe('/matches');
    expect(m.facts).toEqual([]);
    expect(m.image).toBeNull();
    expect(m.sport).toBeNull();
  });

  it('접힌 줄에는 제목이 남아 어느 항목인지 알 수 있다', () => {
    expect(model(chatShareCardFixture('match', 'cancelled', { title: '수요일 풋살' })).collapsed?.title).toBe('수요일 풋살');
  });
});

describe('toChatShareCardModel — 머리', () => {
  it('사진이 없으면 종목 아이콘 머리, 있으면 서버가 말한 모양(와이드·아바타)', () => {
    expect(model(chatShareCardFixture('team_match', 'open')).image).toBeNull();
    expect(model(chatShareCardFixture('team_match', 'open')).sport).toEqual({ code: 'soccer', label: expect.any(String) });
    expect(model(chatShareCardFixture('match', 'open')).image).toEqual({ url: '/uploads/match-1.jpg', shape: 'wide' });
    expect(model(chatShareCardFixture('team', 'open')).image).toEqual({ url: '/uploads/team-1-logo.png', shape: 'avatar' });
  });

  it('같은 출처가 아닌 사진·경로는 버리고, 경로가 없으면 링크가 되지 않는다', () => {
    const external = model(chatShareCardFixture('match', 'open', { image: { url: 'https://evil.example/x.png', shape: 'wide' }, route: 'https://evil.example/m' }));
    const protocolRelative = model(chatShareCardFixture('match', 'open', { image: { url: '//evil.example/x.png', shape: 'wide' }, route: '//evil.example/m' }));

    expect(external.image).toBeNull();
    expect(external.href).toBeNull();
    expect(protocolRelative.image).toBeNull();
    expect(protocolRelative.href).toBeNull();
  });
});

describe('toChatShareCardModel — live 없는 카드', () => {
  it('방 기준 스냅숏(live·viewer null)은 상태·마감·관계 없이 스냅숏 값만 중립 버튼으로 그린다', () => {
    const m = model(chatShareRoomSnapshot(chatShareCardFixture('match', 'open', { viewer: { code: 'host' } })));

    expect(m.chip).toBeNull();
    expect(m.deadline).toBeNull();
    expect(m.viewer).toBeNull();
    expect(m.collapsed).toBeNull();
    expect(m.cta).toBe('자세히 보기');
    expect(m.title).toBe('일요 아침 풋살 한 판');
    expect(m.href).toBe('/matches/match-1');
  });

  it('옛 서버가 저장한 일곱 칸짜리 카드도 그려진다 — sport·image·live·viewer 가 아예 없어도', () => {
    const match = model(legacyChatShareCardFixture('match') as unknown as V1ChatShareCard);
    const schedule = model(legacyChatShareCardFixture('team_schedule') as unknown as V1ChatShareCard);

    expect(match).toMatchObject({ title: '일요 아침 풋살 한 판', href: '/matches/match-1', chip: null, image: null, sport: null, viewer: null, collapsed: null, cta: '자세히 보기' });
    expect(match.facts.map((fact) => fact.icon)).toEqual(['when', 'place']);
    expect(schedule).toMatchObject({ kindLabel: '팀 일정 공유', href: '/teams/team-1/schedules/schedule-1', cta: '일정 보기' });
    expect(schedule.facts.map((fact) => fact.icon)).toEqual(['when', 'place', 'sub']);
  });
});

describe('toChatShareCardModel — 주소로만 만들어지는 네 종류', () => {
  it.each([
    ['team_invite', '팀 초대 공유', '가입 신청하러 가기', '초대 유효', '/invite/test-token-not-a-real-invite'],
    ['tournament', '대회·리그 공유', '참가 신청하러 가기', '접수 중', '/tournaments/tournament-1'],
    ['fixture', '경기 공유', '경기 보기', null, '/tournaments/tournament-1/matches/fixture-1'],
    ['player_card', '선수 카드 공유', '카드 보기', null, '/users/user-1/card'],
  ] as const)('%s: 종류 이름·버튼·열린 상태 칩·경로가 서버 값 그대로 나온다', (kind, kindLabel, cta, chipLabel, href) => {
    const m = model(chatShareCardFixture(kind, 'open'));

    expect(m.kindLabel).toBe(kindLabel);
    expect(m.cta).toBe(cta);
    expect(m.chip?.label ?? null).toBe(chipLabel);
    expect(m.href).toBe(href);
    expect(m.collapsed).toBeNull();
    expect(m.linkLabel).toBe(`${cta}, ${m.title}`);
  });

  describe('상태 칩은 글자·톤·모양이 상태마다 다르다', () => {
    const chip = (kind: V1ChatShareKind, state: V1ChatShareLiveState) => model(chatShareCardFixture(kind, state)).chip;

    it('대회·리그', () => {
      expect(chip('tournament', 'open')).toMatchObject({ label: '접수 중', tone: 'blue', icon: 'live' });
      expect(chip('tournament', 'closing_soon')).toMatchObject({ label: '마감 임박', tone: 'orange', icon: 'clock' });
      expect(chip('tournament', 'scheduled')).toMatchObject({ label: '준비 중', tone: 'grey' });
      expect(chip('tournament', 'live')).toMatchObject({ label: '진행 중', tone: 'blue', icon: 'live' });
      expect(chip('tournament', 'ended')).toMatchObject({ label: '종료', tone: 'grey', icon: 'check' });
    });

    it('경기', () => {
      expect(chip('fixture', 'scheduled')).toMatchObject({ label: '예정', tone: 'grey' });
      expect(chip('fixture', 'live')).toMatchObject({ label: '진행 중', tone: 'blue', icon: 'live' });
      expect(chip('fixture', 'ended')).toMatchObject({ label: '종료', tone: 'grey', icon: 'check' });
    });

    it('팀 초대는 마감이 아니라 만료라고 말하고, 선수 카드는 늘 있는 것이라 상태를 말하지 않는다', () => {
      expect(chip('team_invite', 'open')).toMatchObject({ label: '초대 유효', tone: 'blue' });
      expect(chip('team_invite', 'closing_soon')).toMatchObject({ label: '만료 임박', tone: 'orange' });
      expect(chip('player_card', 'open')).toBeNull();
    });
  });

  describe('버튼', () => {
    it.each(['open', 'closing_soon'] as const)('팀 초대: 팀원이 아니면 %s 에서 가입 신청, 이미 팀원·운영진이면 중립 버튼', (state) => {
      expect(model(chatShareCardFixture('team_invite', state)).cta).toBe('가입 신청하러 가기');
      expect(model(chatShareCardFixture('team_invite', state, { viewer: { code: 'team_member' } })).cta).toBe('자세히 보기');
      expect(model(chatShareCardFixture('team_invite', state, { viewer: { code: 'team_operator' } })).cta).toBe('자세히 보기');
    });

    it('대회·리그: 접수 중일 때만 참가 신청을 권한다', () => {
      expect(model(chatShareCardFixture('tournament', 'open')).cta).toBe('참가 신청하러 가기');
      expect(model(chatShareCardFixture('tournament', 'closing_soon')).cta).toBe('참가 신청하러 가기');
      for (const state of ['scheduled', 'live', 'ended'] as const) expect(model(chatShareCardFixture('tournament', state)).cta).toBe('자세히 보기');
    });

    it('팀 초대 카드의 보는 사람 칩은 팀 카드와 같은 말을 쓴다', () => {
      expect(model(chatShareCardFixture('team_invite', 'open', { viewer: { code: 'team_member' } })).viewer).toBe('내 팀');
    });
  });

  describe('사실 줄', () => {
    const facts = (card: V1ChatShareCard) => model(card).facts;

    it('대회·리그는 일시·장소와 함께 확정된 팀 수를 현재/목표로, 목표가 없으면 현재만 말한다', () => {
      const open = facts(chatShareCardFixture('tournament', 'open'));
      expect(open.map((fact) => fact.icon)).toEqual(['when', 'place', 'people']);
      expect(open.at(-1)?.text).toBe('6/12팀 참가');
      expect(facts(chatShareCardFixture('tournament', 'open', { live: { capacity: { filled: 6, total: null } } })).at(-1)?.text).toBe('6팀 참가');
    });

    it('경기는 대회 이름을 보조 줄로, 공식 결과를 맨 위 줄로 싣고 결과가 없으면 줄을 만들지 않는다', () => {
      const ended = model(chatShareCardFixture('fixture', 'ended', { live: { score: { home: 2, away: 1 } } }));
      expect(ended.facts.map((fact) => fact.icon)).toEqual(['score', 'when', 'place', 'competition']);
      expect(ended.facts[0].text).toBe('결과 2 : 1');
      expect(ended.facts.at(-1)?.text).toBe('제3회 팀밋컵 풋살 대회');
      expect(ended.summary).toMatch(/^결과 2 : 1 · /);
      expect(model(chatShareCardFixture('fixture', 'ended')).facts.some((fact) => fact.icon === 'score')).toBe(false);
    });

    it('팀 초대는 팀 이름 아래 지역을 싣는다', () => {
      expect(facts(chatShareCardFixture('team_invite', 'open')).map((fact) => [fact.icon, fact.text])).toEqual([['place', '서울 강남구']]);
    });

    it('선수 카드는 공유할 때의 종합·등급·출전을 한 줄로, 그 기록임을 작은 글씨로 말한다', () => {
      const m = model(chatShareCardFixture('player_card', 'open'));
      expect(m.facts).toEqual([{ icon: 'stat', text: '종합 78 · 실버 · 출전 12경기' }]);
      expect(m.caption).toBe('공유할 때의 기록이에요');
    });

    it('종합이 없거나 등급을 모르면 그 칸만 빠진다', () => {
      const line = (extra: { overall: number | null; tier: string | null }) =>
        facts(chatShareCardFixture('player_card', 'open', { live: { extra: { ...extra, appearances: 3, expiresAt: null } } }))[0].text;

      expect(line({ overall: null, tier: 'bronze' })).toBe('브론즈 · 출전 3경기');
      expect(line({ overall: 61, tier: 'platinum-from-a-newer-server' })).toBe('종합 61 · 출전 3경기');
      expect(line({ overall: null, tier: null })).toBe('출전 3경기');
    });

    it('기록은 카드를 읽은 뒤에만 있다 — 방 기준 스냅숏에는 숫자도 작은 글씨도 없다', () => {
      const m = model(chatShareRoomSnapshot(chatShareCardFixture('player_card', 'open')));
      expect(m.facts).toEqual([]);
      expect(m.caption).toBeNull();
    });

    it('팀 초대가 들고 오는 자리표시 숫자는 선수 기록처럼 그려지지 않는다', () => {
      const m = model(chatShareCardFixture('team_invite', 'open'));
      expect(m.facts.some((fact) => fact.icon === 'stat')).toBe(false);
      expect(m.caption).toBeNull();
    });
  });

  describe('마감 안내', () => {
    const deadline = (kind: V1ChatShareKind, deadlineAt: string, state: V1ChatShareLiveState = 'open') =>
      model(chatShareCardFixture(kind, state, { live: { deadlineAt } })).deadline;

    it('팀 초대는 마감이 아니라 만료로 센다', () => {
      expect(deadline('team_invite', '2026-12-21T14:59:59.000Z')).toBe('오늘 만료');
      expect(deadline('team_invite', '2026-12-24T14:59:59.000Z')).toBe('초대 만료 D-3');
      expect(deadline('team_invite', '2027-01-10T14:59:59.000Z')).toBe('초대 만료 1/10');
    });

    it('대회·리그는 접수 마감을 센다', () => {
      expect(deadline('tournament', '2026-12-30T14:59:59.000Z')).toBe('접수 마감 D-9');
      expect(deadline('tournament', '2026-12-30T14:59:59.000Z', 'live')).toBeNull();
    });

    it('경기와 선수 카드에는 마감이 없다', () => {
      expect(deadline('fixture', '2026-12-30T14:59:59.000Z', 'scheduled')).toBeNull();
      expect(deadline('player_card', '2026-12-30T14:59:59.000Z')).toBeNull();
    });
  });

  describe('접힌 줄', () => {
    it.each([
      ['team_invite', 'expired', '만료된 팀 초대예요'],
      ['team_invite', 'revoked', '회수된 팀 초대예요'],
      ['tournament', 'closed', '마감된 대회·리그이에요'],
      ['fixture', 'cancelled', '취소된 경기예요'],
      ['player_card', 'unavailable', '볼 수 없는 선수 카드예요'],
    ] as const)('%s %s → "%s"', (kind, state, lead) => {
      const m = model(chatShareCardFixture(kind, state));

      expect(m.collapsed).toMatchObject({ state, lead });
      expect(m.chip).toBeNull();
      expect(m.deadline).toBeNull();
    });

    it('만료·회수된 초대와 숨긴 선수 카드는 링크가 아니다 — 서버가 준 /teams·/home 은 자리표시일 뿐이다', () => {
      // The server sends these as tokenless placeholders; a card that still carried the invite path must not be a link either.
      for (const state of ['expired', 'revoked', 'unavailable'] as const) {
        expect(model(chatShareCardFixture('team_invite', state)).href).toBeNull();
        expect(model(chatShareCardFixture('team_invite', state, { route: '/teams' })).href).toBeNull();
      }
      expect(model(unavailableChatShareCardFixture('team_invite')).href).toBeNull();
      expect(model(unavailableChatShareCardFixture('player_card')).href).toBeNull();
    });

    it('대회·리그와 경기는 접혀도 가던 곳이나 종류별 목록으로 이어진다', () => {
      expect(model(chatShareCardFixture('tournament', 'closed')).href).toBe('/tournaments/tournament-1');
      expect(model(unavailableChatShareCardFixture('tournament')).href).toBe('/tournaments');
      expect(model(unavailableChatShareCardFixture('fixture')).href).toBe('/tournaments');
    });

    it('접히지 않은 초대는 서버가 준 경로를 그대로 쓴다', () => {
      expect(model(chatShareCardFixture('team_invite', 'open')).href).toBe('/invite/test-token-not-a-real-invite');
      expect(model(chatShareCardFixture('team_invite', 'closing_soon')).href).toBe('/invite/test-token-not-a-real-invite');
    });
  });

  describe('머리', () => {
    it('선수 카드의 사진은 아바타형으로 내려온다', () => {
      expect(model(chatShareCardFixture('player_card', 'open')).image).toEqual({ url: '/uploads/user-1.jpg', shape: 'avatar' });
      expect(model(chatShareCardFixture('player_card', 'open', { image: null })).image).toBeNull();
      expect(model(chatShareCardFixture('player_card', 'open')).sport).toBeNull();
    });

    it('팀 초대는 팀 로고를 아바타로, 경기는 사진 없이 종목 아이콘 머리다', () => {
      expect(model(chatShareCardFixture('team_invite', 'open')).image?.shape).toBe('avatar');
      expect(model(chatShareCardFixture('fixture', 'scheduled')).image).toBeNull();
      expect(model(chatShareCardFixture('fixture', 'scheduled')).sport?.code).toBe('futsal');
    });
  });
});

describe('isAddressOnlyText — 글이 주소 하나뿐인가', () => {
  it.each([
    'https://teameet.co.kr/tournaments/abc',
    '  https://teameet.co.kr/tournaments/abc  ',
    'http://localhost:3013/matches/abc?from=chat',
    '/invite/abcdef',
    'https://teameet.co.kr/users/abc/card.',
  ])('"%s" → 주소뿐', (text) => {
    expect(isAddressOnlyText(text)).toBe(true);
  });

  it.each([
    '이거 봐 https://teameet.co.kr/tournaments/abc',
    'https://teameet.co.kr/tournaments/abc 여기야',
    'https://teameet.co.kr/tournaments/abc에서 봐',
    'https://teameet.co.kr/tournaments/abc에서',
    'https://teameet.co.kr/tournaments/abc\nhttps://teameet.co.kr/matches/def',
    '우리 대회',
    '/shrug 😅',
    '',
    '   ',
  ])('"%s" → 글이 더 있다', (text) => {
    expect(isAddressOnlyText(text)).toBe(false);
  });
});

describe('isChatShareKind — 이 번들이 그릴 줄 아는 종류', () => {
  it.each(KINDS)('%s 는 그릴 수 있다', (kind) => {
    expect(isChatShareKind(kind)).toBe(true);
  });

  it.each(['season_pass', 'Match', '', 'constructor', null, undefined, 3, {}])('%j 는 모르는 종류다', (kind) => {
    expect(isChatShareKind(kind)).toBe(false);
  });
});

describe('toChatShareCardModel — 팀 방의 참석 응답', () => {
  const schedule = (state: V1ChatShareLiveState, rsvp: ReturnType<typeof chatShareRsvpFixture> | null) => model(chatShareCardFixture('team_schedule', state, { rsvp })).rsvp;

  it('응답 전: 버튼이 열려 있고 고른 것이 없으며, 첫 응답은 버전 0 으로 보낸다', () => {
    expect(schedule('scheduled', chatShareRsvpFixture())).toEqual({
      teamId: 'team-1',
      scheduleId: 'schedule-1',
      version: 0,
      open: true,
      selected: null,
      note: '내 응답: 아직 안 했어요',
    });
  });

  it.each([
    ['GOING', '참석'],
    ['MAYBE', '미정'],
    ['NOT_GOING', '불참'],
  ] as const)('%s 로 답한 사람: 그 버튼이 눌려 있고 다음 응답은 카드의 버전으로 보낸다', (status, label) => {
    const rsvp = schedule('scheduled', chatShareRsvpFixture({ response: { status, version: 3, waitlistPosition: null } }));

    expect(rsvp).toMatchObject({ open: true, selected: status, version: 3, note: `내 응답: ${label}` });
  });

  it('정원이 차서 대기가 된 응답은 참석 버튼이 눌린 채 대기 순번을 말한다', () => {
    const rsvp = schedule('scheduled', chatShareRsvpFixture({ response: { status: 'WAITLISTED', version: 1, waitlistPosition: 2 } }));

    expect(rsvp).toMatchObject({ open: true, selected: 'GOING', note: '내 응답: 참석 대기 2번째' });
  });

  it('마감이 지난 일정: 버튼 없이 내 응답과 마감을 말한다', () => {
    const answered = schedule('scheduled', chatShareRsvpFixture({ open: false, response: { status: 'MAYBE', version: 2, waitlistPosition: null } }));
    const unanswered = schedule('scheduled', chatShareRsvpFixture({ open: false }));

    expect(answered).toMatchObject({ open: false, selected: 'MAYBE', note: '내 응답: 미정 · 응답이 마감됐어요' });
    expect(unanswered).toMatchObject({ open: false, selected: null, note: '응답하지 않았어요 · 응답이 마감됐어요' });
  });

  it('끝난 일정은 마감 안내 없이 내 응답만 말한다', () => {
    const rsvp = schedule('ended', chatShareRsvpFixture({ open: false, response: { status: 'GOING', version: 1, waitlistPosition: null } }));

    expect(rsvp).toMatchObject({ open: false, selected: 'GOING', note: '내 응답: 참석' });
  });

  it('서버가 열려 있다고 해도 끝난 일정에는 버튼을 열지 않는다', () => {
    expect(schedule('ended', chatShareRsvpFixture({ open: true }))?.open).toBe(false);
  });

  it.each([
    ['서버가 응답 칸을 주지 않은 카드(팀 방이 아니거나 팀원이 아닌 사람)', 'scheduled', null],
    ['취소된 일정은 한 줄 카드라 응답 칸이 없다', 'cancelled', chatShareRsvpFixture({ open: false })],
    ['볼 수 없는 카드', 'unavailable', chatShareRsvpFixture()],
  ] as const)('%s', (_name, state, rsvp) => {
    expect(schedule(state, rsvp)).toBeNull();
  });

  it('일정이 아닌 카드는 응답 칸을 가져도 그리지 않는다', () => {
    expect(model(chatShareCardFixture('match', 'open', { rsvp: chatShareRsvpFixture() })).rsvp).toBeNull();
  });

  it('상태가 덧입혀지기 전의 방 기준 카드(live 없음)에는 응답 칸이 없다', () => {
    expect(model(chatShareCardFixture('team_schedule', 'scheduled', { rsvp: chatShareRsvpFixture(), live: null })).rsvp).toBeNull();
  });
});
