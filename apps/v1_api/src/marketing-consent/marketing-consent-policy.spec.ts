import {
  hasMarketingConsent,
  formatKstKoreanDate,
  formatKstKoreanDateTime,
  marketingReconfirmDueAt,
  marketingReconfirmNoticeAt,
  nextMarketingReconfirmDueAt,
} from './marketing-consent-policy';

describe('marketing consent reconfirmation schedule', () => {
  // 2026-12-19 14:32 KST
  const consentedAt = new Date('2026-12-19T05:32:00.000Z');

  it('sends the notice at 10:00 KST thirty days before each 2-year anniversary of the KST consent date', () => {
    expect(marketingReconfirmDueAt(consentedAt, 1).toISOString()).toBe('2028-12-18T15:00:00.000Z'); // 2028-12-19 00:00 KST
    expect(marketingReconfirmNoticeAt(consentedAt, 1).toISOString()).toBe('2028-11-19T01:00:00.000Z'); // 2028-11-19 10:00 KST
    expect(marketingReconfirmNoticeAt(consentedAt, 2).toISOString()).toBe('2030-11-19T01:00:00.000Z');
  });

  it('uses the KST calendar date, not the UTC one, for a consent given just after midnight KST', () => {
    const lateNight = new Date('2026-12-18T15:10:00.000Z'); // 2026-12-19 00:10 KST
    expect(marketingReconfirmDueAt(lateNight, 1).toISOString()).toBe('2028-12-18T15:00:00.000Z');
  });

  it('points at the next anniversary whose notice has not gone out yet', () => {
    expect(nextMarketingReconfirmDueAt(consentedAt, new Date('2027-01-01T00:00:00Z')).toISOString()).toBe('2028-12-18T15:00:00.000Z');
    // One minute before the first notice: still the first anniversary.
    expect(nextMarketingReconfirmDueAt(consentedAt, new Date('2028-11-19T00:59:00Z')).toISOString()).toBe('2028-12-18T15:00:00.000Z');
    // Once the first notice is out, the next one is two years later.
    expect(nextMarketingReconfirmDueAt(consentedAt, new Date('2028-11-19T01:00:00Z')).toISOString()).toBe('2030-12-18T15:00:00.000Z');
  });

  it('formats dates in KST for notices', () => {
    expect(formatKstKoreanDate(consentedAt)).toBe('2026년 12월 19일');
    expect(formatKstKoreanDateTime(consentedAt)).toBe('2026년 12월 19일 14:32');
  });
});

describe('hasMarketingConsent', () => {
  it('counts only a switched-on preference that has a recorded consent', () => {
    expect(hasMarketingConsent({ marketingEnabled: true, marketingConsentedAt: new Date() })).toBe(true);
    expect(hasMarketingConsent({ marketingEnabled: true, marketingConsentedAt: null })).toBe(false);
    expect(hasMarketingConsent({ marketingEnabled: false, marketingConsentedAt: new Date() })).toBe(false);
    expect(hasMarketingConsent(null)).toBe(false);
  });
});
