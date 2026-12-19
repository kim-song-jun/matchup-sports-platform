import {
  approvalExpiresAt, frameAdvertisement, isAdEventLink, isAdTemplateApproved, planAtApproval, planAtSubmit, type CampaignTiming,
} from './push-campaign-policy';

/** 한국 시간 그대로 적는다(+09:00). */
const kst = (local: string) => new Date(`${local}+09:00`);
const NEXT_9 = kst('2026-12-20T09:00:00');
const general = { urgent: false, advertisement: false };

describe('push campaign timing (P22-night=a, S10)', () => {
  describe('승인 요청 때', () => {
    it.each([
      ['2026-12-19T20:59:00', { kind: 'send_now' }],
      ['2026-12-19T21:00:00', { kind: 'schedule', at: NEXT_9, nightDeferred: true }],
      ['2026-12-20T08:59:00', { kind: 'schedule', at: NEXT_9, nightDeferred: true }],
      ['2026-12-20T09:00:00', { kind: 'send_now' }],
    ])('「승인되면 바로」 일반 공지를 %s(KST)에 요청하면 %o', (at, expected) => {
      expect(planAtSubmit({ ...general, requestedSendAt: null }, kst(at))).toEqual(expected);
    });

    it('긴급 공지는 밤에도 바로, 광고는 밤에 「바로」를 고를 수 없다', () => {
      const night = kst('2026-12-19T22:40:00');
      expect(planAtSubmit({ requestedSendAt: null, urgent: true, advertisement: false }, night)).toEqual({ kind: 'send_now' });
      expect(planAtSubmit({ requestedSendAt: null, urgent: false, advertisement: true }, night))
        .toMatchObject({ kind: 'error', error: { code: 'CAMPAIGN_AD_QUIET_HOURS' } });
      expect(planAtSubmit({ requestedSendAt: null, urgent: false, advertisement: true }, kst('2026-12-19T14:00:00'))).toEqual({ kind: 'send_now' });
    });

    it('예약 시각은 미래의 9~21시만 — 20:59 는 되고 21:00·08:59·지난 시각은 안 된다(광고도 같다)', () => {
      const now = kst('2026-12-19T12:00:00');
      for (const advertisement of [false, true]) {
        const plan = (at: string) => planAtSubmit({ requestedSendAt: kst(at), urgent: false, advertisement }, now);
        expect(plan('2026-12-19T20:59:00')).toEqual({ kind: 'schedule', at: kst('2026-12-19T20:59:00'), nightDeferred: false });
        expect(plan('2026-12-19T21:00:00')).toMatchObject({ error: { code: 'CAMPAIGN_SCHEDULE_OUT_OF_WINDOW' } });
        expect(plan('2026-12-20T08:59:00')).toMatchObject({ error: { code: 'CAMPAIGN_SCHEDULE_OUT_OF_WINDOW' } });
        expect(plan('2026-12-19T11:00:00')).toMatchObject({ error: { code: 'CAMPAIGN_SCHEDULE_IN_PAST' } });
      }
    });
  });

  describe('승인할 때', () => {
    const immediate: CampaignTiming = { requestedSendAt: null, scheduledAt: null, nightDeferred: false, ...general };
    const deferred: CampaignTiming = { ...immediate, scheduledAt: NEXT_9, nightDeferred: true };

    it('낮에 요청한 「바로」를 밤에 승인하면 다음 9시, 낮에 승인하면 바로', () => {
      expect(planAtApproval(immediate, kst('2026-12-19T23:00:00'))).toEqual({ kind: 'schedule', at: NEXT_9, nightDeferred: true });
      expect(planAtApproval(immediate, kst('2026-12-19T15:00:00'))).toEqual({ kind: 'send_now' });
    });

    it('밤에 요청해 9시로 미룬 발송을 9시 전에 승인하면 그 9시, 9시가 지나 승인하면 승인자에게 묻는다', () => {
      expect(planAtApproval(deferred, kst('2026-12-20T08:30:00'))).toEqual({ kind: 'schedule', at: NEXT_9, nightDeferred: true });
      expect(planAtApproval(deferred, kst('2026-12-20T09:05:00'))).toEqual({
        kind: 'error',
        error: expect.objectContaining({ code: 'CAMPAIGN_SEND_TIME_PASSED', details: { scheduledAt: NEXT_9.toISOString() } }),
      });
    });

    it('지난 뒤에는 「지금 보내기」(낮만) 또는 9~21시 「다시 예약」을 고른다', () => {
      const late = kst('2026-12-20T10:00:00');
      expect(planAtApproval(deferred, late, { mode: 'now' })).toEqual({ kind: 'send_now' });
      expect(planAtApproval(deferred, kst('2026-12-20T22:00:00'), { mode: 'now' })).toMatchObject({ error: { code: 'CAMPAIGN_QUIET_HOURS' } });
      expect(planAtApproval(deferred, late, { mode: 'reschedule', at: kst('2026-12-20T13:00:00') }))
        .toEqual({ kind: 'schedule', at: kst('2026-12-20T13:00:00'), nightDeferred: false });
      expect(planAtApproval(deferred, late, { mode: 'reschedule', at: kst('2026-12-20T22:00:00') }))
        .toMatchObject({ error: { code: 'CAMPAIGN_SCHEDULE_OUT_OF_WINDOW' } });
      // 지나지 않았는데 고르면 조용히 무시하지 않는다.
      expect(planAtApproval(deferred, kst('2026-12-20T08:00:00'), { mode: 'now' })).toMatchObject({ error: { code: 'CAMPAIGN_LATE_CHOICE_NOT_NEEDED' } });
    });

    it('긴급 공지는 밤에 승인해도 바로, 광고는 밤에 승인해 미룰 수 없다', () => {
      const night = kst('2026-12-19T23:00:00');
      expect(planAtApproval({ ...immediate, urgent: true }, night)).toEqual({ kind: 'send_now' });
      expect(planAtApproval({ ...immediate, advertisement: true }, night)).toMatchObject({ error: { code: 'CAMPAIGN_AD_QUIET_HOURS' } });
    });

    it('작성자가 고른 예약 시각이 지났으면 만료다', () => {
      const scheduled: CampaignTiming = { ...immediate, requestedSendAt: kst('2026-12-19T10:00:00'), scheduledAt: kst('2026-12-19T10:00:00') };
      expect(planAtApproval(scheduled, kst('2026-12-19T09:30:00'))).toEqual({ kind: 'schedule', at: kst('2026-12-19T10:00:00'), nightDeferred: false });
      expect(planAtApproval(scheduled, kst('2026-12-19T10:00:00'))).toMatchObject({ error: { code: 'CAMPAIGN_EXPIRED' } });
    });
  });

  it('승인 대기는 24시간 뒤, 예약 시각이 더 이르면 그때 만료된다(Q-expiry=24h)', () => {
    const submitted = kst('2026-12-19T10:00:00');
    expect(approvalExpiresAt(submitted, null)).toEqual(kst('2026-12-20T10:00:00'));
    expect(approvalExpiresAt(submitted, kst('2026-12-19T15:00:00'))).toEqual(kst('2026-12-19T15:00:00'));
    expect(approvalExpiresAt(submitted, kst('2026-12-21T15:00:00'))).toEqual(kst('2026-12-20T10:00:00'));
  });
});

describe('광고 고정 틀(S09·S11)', () => {
  it('제목 앞 「(광고)」는 운영자가 직접 붙여도 한 번만, 본문 끝에 수신거부 안내', () => {
    for (const title of ['겨울 리그 얼리버드', '(광고) 겨울 리그 얼리버드', '(광고)(광고) 겨울 리그 얼리버드']) {
      const framed = frameAdvertisement(title, '참가비 10% 할인돼요.');
      expect(framed.title).toBe('(광고) 팀밋 · 겨울 리그 얼리버드');
      expect(framed.title.match(/\(광고\)/g)).toHaveLength(1);
      expect(framed.body).toBe('참가비 10% 할인돼요.\n수신거부: 내 정보 › 알림 설정에서 광고 알림 끄기');
    }
    expect(frameAdvertisement('x', null).body).toBe('수신거부: 내 정보 › 알림 설정에서 광고 알림 끄기');
  });

  it.each([
    ['/events', true], ['/events?sport=futsal', true], ['/tournaments/campaigns/winter-2026', true],
    ['/matches', false], ['/events/../admin', false], ['/admin/events', false], ['//evil.example/events', false],
    ['https://teameet.co.kr/events', false], ['/tournaments/campaigns/', false], ['/tournaments/abc', false],
  ])('광고 링크 %s → 이벤트 페이지 %s', (link, ok) => {
    expect(isAdEventLink(link)).toBe(ok);
  });

  it('고정 틀 확인 설정은 정확히 true 일 때만 열린다(기본은 막힘)', () => {
    expect(isAdTemplateApproved({})).toBe(false);
    expect(isAdTemplateApproved({ PUSH_AD_TEMPLATE_APPROVED: '1' })).toBe(false);
    expect(isAdTemplateApproved({ PUSH_AD_TEMPLATE_APPROVED: 'true' })).toBe(true);
  });
});
