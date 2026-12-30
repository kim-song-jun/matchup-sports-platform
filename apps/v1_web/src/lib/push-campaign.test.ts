import { describe, expect, it } from 'vitest';
import {
  AD_OPT_OUT_NOTICE,
  AD_TITLE_PREFIX,
  EMPTY_CAMPAIGN_FORM,
  buildAudiencePayload,
  buildWritePayload,
  describeAudience,
  formFromCampaign,
  framePushContent,
  isAdEventLinkShape,
  isKstQuietHour,
  nextKstNineAm,
  engagementLabel,
  rejectedFieldMessage,
  toAppPath,
  sendPlanText,
  sendTimingLabel,
  validateCampaignForm,
  type CampaignForm,
} from './push-campaign';

const at = (kst: string) => new Date(`${kst}+09:00`);
const form = (patch: Partial<CampaignForm> = {}): CampaignForm => ({ ...EMPTY_CAMPAIGN_FORM, title: '주말 경기 안내', ...patch });
const NOON = at('2026-12-19T12:00:00');
const MIDNIGHT = at('2026-12-19T23:30:00');

describe('quiet hours (KST 21:00-09:00)', () => {
  it.each([
    ['2026-12-19T08:59:00', true],
    ['2026-12-19T09:00:00', false],
    ['2026-12-19T20:59:00', false],
    ['2026-12-19T21:00:00', true],
  ])('%s -> quiet=%s', (kst, quiet) => {
    expect(isKstQuietHour(at(kst))).toBe(quiet);
  });

  it('points at the next 09:00 — today when it is still the small hours, tomorrow otherwise, never the past', () => {
    expect(nextKstNineAm(at('2026-12-19T23:30:00')).toISOString()).toBe(at('2026-12-20T09:00:00').toISOString());
    expect(nextKstNineAm(at('2026-12-19T03:00:00')).toISOString()).toBe(at('2026-12-19T09:00:00').toISOString());
    expect(nextKstNineAm(at('2026-12-19T10:00:00')).toISOString()).toBe(at('2026-12-20T09:00:00').toISOString());
  });
});

describe('advertisement frame', () => {
  it('wraps an ad in the fixed title prefix and appends the opt-out line', () => {
    expect(framePushContent({ title: '신년 이벤트', body: '참가하세요', isAdvertisement: true })).toEqual({
      title: `${AD_TITLE_PREFIX}신년 이벤트`,
      body: `참가하세요\n${AD_OPT_OUT_NOTICE}`,
    });
  });

  it('never doubles a "(광고)" or "팀밋 ·" the operator typed themselves', () => {
    expect(framePushContent({ title: '(광고) (광고) 신년 이벤트', body: '', isAdvertisement: true }).title).toBe(`${AD_TITLE_PREFIX}신년 이벤트`);
    expect(framePushContent({ title: '(광고) 팀밋 · 신년 이벤트', body: '', isAdvertisement: true }).title).toBe(`${AD_TITLE_PREFIX}신년 이벤트`);
  });

  it('uses the shared opt-out wording, once, even when the body already ends with it', () => {
    expect(AD_OPT_OUT_NOTICE).toBe('수신거부: 내 정보 › 알림 설정');
    expect(framePushContent({ title: '이벤트', body: '', isAdvertisement: true }).body).toBe(AD_OPT_OUT_NOTICE);
    expect(framePushContent({ title: '이벤트', body: `참가하세요\n${AD_OPT_OUT_NOTICE}`, isAdvertisement: true }).body).toBe(`참가하세요\n${AD_OPT_OUT_NOTICE}`);
  });

  it('leaves a normal notice exactly as typed', () => {
    expect(framePushContent({ title: ' 안내 ', body: '', isAdvertisement: false })).toEqual({ title: '안내', body: null });
  });

  it('accepts only in-app event pages as an ad link', () => {
    expect(['/events', '/events/', '/events?utm=x', '/tournaments/campaigns/abc-1', '/tournaments/campaigns/abc-1?utm=x'].every(isAdEventLinkShape)).toBe(true);
    expect(['/events/winter', '/tournaments/123', 'https://example.com/events', '/eventsx', '/notices/1', '/tournaments/campaigns/'].some(isAdEventLinkShape)).toBe(false);
  });
});

describe('write payload', () => {
  it('sends only the conditions that are set, and turns the joined range into exclusive KST midnights', () => {
    const payload = buildWritePayload(form({ gender: 'female', sportIds: ['s1'], lastLogin: 'inactive_over:30', joinedFrom: '2026-12-01', joinedTo: '2026-12-10' }));
    expect(payload).toMatchObject({
      target: 'broadcast', gender: 'female', sportIds: ['s1'], lastLoginRule: 'inactive_over', lastLoginDays: 30,
      joinedFrom: at('2026-12-01T00:00:00').toISOString(), joinedTo: at('2026-12-11T00:00:00').toISOString(),
    });
    expect(payload).not.toHaveProperty('regionIds');
    expect(payload).not.toHaveProperty('competitionId');
  });

  it('drops stale audience conditions once the target is one user', () => {
    const payload = buildAudiencePayload(form({ target: 'user', user: { id: 'u1', label: '민수' }, gender: 'male', sportIds: ['s1'] }));
    expect(payload).toEqual({ target: 'user', targetUserId: 'u1' });
  });

  it('flags advertising on the audience so the preview counts only consenting members', () => {
    expect(buildAudiencePayload(form({ isAdvertisement: true })).isAdvertisement).toBe(true);
    expect(buildAudiencePayload(form()).isAdvertisement).toBeUndefined();
  });

  it('an urgent send carries the reason and never a schedule; a normal scheduled send carries the schedule', () => {
    const scheduled = { timing: 'scheduled' as const, scheduledAtLocal: '2026-12-20T10:00' };
    const urgent = buildWritePayload(form({ ...scheduled, urgent: true, urgentReason: '경기장 변경' }));
    expect(urgent.urgentReason).toBe('경기장 변경');
    expect(urgent.requestedSendAt).toBeUndefined();
    const normal = buildWritePayload(form({ ...scheduled, urgent: false, urgentReason: '남은 값' }));
    expect(normal.requestedSendAt).toBe(at('2026-12-20T10:00:00').toISOString());
    expect(normal.urgentReason).toBeUndefined();
  });

  it('round-trips a saved campaign back into the same payload', () => {
    const source = form({ gender: 'male', regionIds: ['r1', 'r2'], joinedFrom: '2026-11-01', joinedTo: '2026-11-30', timing: 'scheduled', scheduledAtLocal: '2026-12-20T10:00', deepLink: '/notices/1', body: '내용' });
    const payload = buildWritePayload(source);
    const restored = formFromCampaign({
      target: payload.target, targetUserId: null, targetUserName: null, gender: payload.gender ?? null, sportIds: [], regionIds: payload.regionIds ?? [],
      lastLoginRule: null, lastLoginDays: null, joinedFrom: payload.joinedFrom ?? null, joinedTo: payload.joinedTo ?? null,
      isAdvertisement: false, title: payload.title, requestedSendAt: payload.requestedSendAt ?? null,
      body: payload.body ?? null, deepLink: payload.deepLink ?? null, urgentReason: null, competition: null,
    });
    expect(buildWritePayload(restored)).toEqual(payload);
  });

  it('restores the saved recipient by name, so a reopened single-user draft does not say "selected member"', () => {
    const saved = { target: 'user' as const, targetUserId: 'user-9', gender: null, sportIds: [], regionIds: [], lastLoginRule: null, lastLoginDays: null, joinedFrom: null, joinedTo: null, isAdvertisement: false, title: '안내', requestedSendAt: null, body: null, deepLink: null, urgentReason: null, competition: null };
    expect(formFromCampaign({ ...saved, targetUserName: '민수' }).user).toEqual({ id: 'user-9', label: '민수' });
    expect(formFromCampaign({ ...saved, targetUserName: null }).user).toEqual({ id: 'user-9', label: '선택한 회원' });
  });
});

describe('form validation', () => {
  it('passes a complete form', () => {
    expect(validateCampaignForm(form(), NOON, 'send')).toEqual({});
  });

  it('asks for a title, a recipient and an urgent reason', () => {
    expect(validateCampaignForm(form({ title: '  ' }), NOON, 'send').title).toBeDefined();
    expect(validateCampaignForm(form({ target: 'user' }), NOON, 'send').recipient).toBeDefined();
    expect(validateCampaignForm(form({ target: 'competition' }), NOON, 'send').recipient).toBeDefined();
    expect(validateCampaignForm(form({ urgent: true, urgentReason: ' ' }), NOON, 'send').urgentReason).toBeDefined();
    expect(validateCampaignForm(form({ urgent: true, urgentReason: '변경' }), NOON, 'send').urgentReason).toBeUndefined();
  });

  it('rejects a schedule that is in the past or inside quiet hours, accepts a daytime future one', () => {
    const check = (local: string) => validateCampaignForm(form({ timing: 'scheduled', scheduledAtLocal: local }), NOON, 'send').schedule;
    expect(check('2026-12-19T09:00')).toMatch(/지났/);
    expect(check('2026-12-20T22:00')).toMatch(/9시~21시/);
    expect(check('')).toBeDefined();
    expect(check('2026-12-20T10:00')).toBeUndefined();
  });

  it('blocks sending an ad at night, but lets the same ad be saved, test-sent, or scheduled for the day', () => {
    expect(validateCampaignForm(form({ isAdvertisement: true }), MIDNIGHT, 'send').schedule).toMatch(/광고/);
    expect(validateCampaignForm(form({ isAdvertisement: true }), MIDNIGHT, 'save').schedule).toBeUndefined();
    expect(validateCampaignForm(form({ isAdvertisement: true }), NOON, 'send').schedule).toBeUndefined();
    expect(validateCampaignForm(form({ isAdvertisement: true, timing: 'scheduled', scheduledAtLocal: '2026-12-20T10:00' }), MIDNIGHT, 'send').schedule).toBeUndefined();
  });

  it('keeps the other rules on a save: a past schedule still cannot be written', () => {
    expect(validateCampaignForm(form({ timing: 'scheduled', scheduledAtLocal: '2026-12-19T09:00' }), NOON, 'save').schedule).toMatch(/지났/);
  });

  it('requires an in-app event page for an ad link only', () => {
    expect(validateCampaignForm(form({ isAdvertisement: true, deepLink: '/tournaments/123' }), NOON, 'send').deepLink).toBeDefined();
    expect(validateCampaignForm(form({ isAdvertisement: true, deepLink: '/events' }), NOON, 'send').deepLink).toBeUndefined();
    expect(validateCampaignForm(form({ deepLink: '/tournaments/123' }), NOON, 'send').deepLink).toBeUndefined();
  });
});

describe('pasted links', () => {
  it.each([
    ['https://teameet.co.kr/tournaments/abc', '/tournaments/abc'],
    [' https://alpha.teameet.co.kr/tournaments/abc?tab=rules#top ', '/tournaments/abc?tab=rules#top'],
    ['//teameet.co.kr/home', '/home'],
    ['www.teameet.co.kr', '/'],
    ['tournaments/abc', '/tournaments/abc'],
    ['/tournaments/abc', '/tournaments/abc'],
    ['https://teameet.co.kr.example.com/a', 'https://teameet.co.kr.example.com/a'],
    ['naver.com/abc', 'naver.com/abc'],
    ['없음', '없음'],
    ['', ''],
  ])('%s -> %s', (typed, path) => {
    expect(toAppPath(typed)).toBe(path);
  });

  it('writes the in-app path, and flags another site under the link field before the server does', () => {
    expect(buildWritePayload(form({ deepLink: 'https://teameet.co.kr/tournaments/abc' })).deepLink).toBe('/tournaments/abc');
    expect(validateCampaignForm(form({ deepLink: 'https://naver.com' }), NOON, 'save').deepLink).toMatch(/팀밋 화면 주소/);
    expect(validateCampaignForm(form({ deepLink: 'tournaments/abc' }), NOON, 'save').deepLink).toBeUndefined();
  });

  it('names the rejected fields, and stays out of the way when it knows none', () => {
    expect(rejectedFieldMessage([{ field: 'deepLink' }, { field: 'requestedSendAt' }])).toBe("'이동 링크', '예약 시각' 칸을 확인해 주세요.");
    expect(rejectedFieldMessage([{ field: 'unknown' }])).toBeNull();
    expect(rejectedFieldMessage(null)).toBeNull();
  });
});

describe('labels', () => {
  const names = { sports: new Map([['s1', '축구'], ['s2', '풋살']]), regions: new Map([['r1', '서울']]) };
  const base = { target: 'broadcast' as const, gender: null, sportIds: [], regionIds: [], lastLoginRule: null, lastLoginDays: null, joinedFrom: null, joinedTo: null, isAdvertisement: false };

  it('describes the audience in one line, with the joined range ending on its last included day', () => {
    expect(describeAudience(base, names)).toBe('전체 회원');
    expect(describeAudience({ ...base, gender: 'female', sportIds: ['s1', 's2'], regionIds: ['r1'], lastLoginRule: 'inactive_over', lastLoginDays: 30, joinedFrom: at('2026-12-01T00:00:00').toISOString(), joinedTo: at('2026-12-11T00:00:00').toISOString(), isAdvertisement: true }, names))
      .toBe('전체 회원 · 광고 수신 동의 회원 · 여성 · 축구·풋살 · 서울 · 30일 넘게 미접속 · 2026-12-01~2026-12-10 가입');
    expect(describeAudience({ ...base, target: 'competition' }, names, )).toBe('대회·리그 참가팀');
    expect(describeAudience({ ...base, target: 'user' }, names)).toBe('특정 회원 1명');
    expect(describeAudience({ ...base, target: 'user', targetUserName: '민수' }, names)).toBe('민수님 1명');
  });

  it('shows opened and read as separate counts, and says so when a send has no record of either', () => {
    expect(engagementLabel(150, 1200)).toBe('열람 150명 · 읽음 1,200명');
    expect(engagementLabel(0, 0)).toBe('열람 0명 · 읽음 0명');
    expect(engagementLabel(null, null)).toBe('열람 기록 없음');
  });

  it('says when a send goes out, and when the planned time has already passed', () => {
    expect(sendPlanText({ urgent: false, requestedSendAt: null }, NOON)).toBe('바로 보내요.');
    expect(sendPlanText({ urgent: false, requestedSendAt: null }, MIDNIGHT)).toMatch(/야간이라 12\/20 \(일\) 09:00/);
    expect(sendPlanText({ urgent: true, requestedSendAt: null }, MIDNIGHT)).toBe('바로 보내요.');
    expect(sendPlanText({ urgent: false, requestedSendAt: at('2026-12-20T10:00:00').toISOString() }, NOON)).toBe('12/20 (일) 10:00에 보내요.');
    expect(sendPlanText({ urgent: false, requestedSendAt: at('2026-12-19T09:00:00').toISOString() }, NOON)).toMatch(/이미 지났어요/);
  });

  it('marks a night-deferred reservation on the card line', () => {
    const scheduled = { status: 'scheduled' as const, requestedSendAt: null, scheduledAt: at('2026-12-20T09:00:00').toISOString(), nightDeferred: true, urgent: false, sentAt: null };
    expect(sendTimingLabel(scheduled, NOON)).toBe('12/20 (일) 09:00 · 야간이라 미룸');
    expect(sendTimingLabel({ ...scheduled, nightDeferred: false }, NOON)).toBe('12/20 (일) 09:00');
  });
});
