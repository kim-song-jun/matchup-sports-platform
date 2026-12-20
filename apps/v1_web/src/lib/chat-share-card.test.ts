import { describe, expect, it } from 'vitest';
import { chatShareCardFixture, chatShareRoomSnapshot, legacyChatShareCardFixture, unavailableChatShareCardFixture } from '@/test/msw/chat-share-cards';
import type { V1ChatShareCard, V1ChatShareKind, V1ChatShareLiveState, V1ChatShareViewerCode } from '@/types/api';
import { toChatShareCardModel } from './chat-share-card';

// 2026-12-21 12:00 KST.
const NOW = new Date('2026-12-21T03:00:00.000Z');
const KINDS: V1ChatShareKind[] = ['team_schedule', 'match', 'team_match', 'team'];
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
