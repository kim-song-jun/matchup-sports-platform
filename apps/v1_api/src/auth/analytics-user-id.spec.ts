import { analyticsUserId } from './analytics-user-id';

const KEY = 'k'.repeat(32);
const ON = { GA_USER_ID_ENABLED: 'true', GA_USER_ID_SECRET: KEY } as NodeJS.ProcessEnv;
const MEMBER_A = '3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b';
const MEMBER_B = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

describe('analyticsUserId', () => {
  it('returns the same value for the same member and a different one for another member', () => {
    expect(analyticsUserId(MEMBER_A, ON)).toBe(analyticsUserId(MEMBER_A, ON));
    expect(analyticsUserId(MEMBER_A, ON)).not.toBe(analyticsUserId(MEMBER_B, ON));
  });

  it('is a keyed hash: the UUID does not appear in it and another key gives another value', () => {
    const value = analyticsUserId(MEMBER_A, ON);
    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(value).not.toContain(MEMBER_A);
    expect(value).not.toContain(MEMBER_A.replace(/-/g, ''));
    expect(analyticsUserId(MEMBER_A, { ...ON, GA_USER_ID_SECRET: 'j'.repeat(32) })).not.toBe(value);
  });

  it.each([
    ['flag unset', { GA_USER_ID_SECRET: KEY }],
    ['flag false', { GA_USER_ID_ENABLED: 'false', GA_USER_ID_SECRET: KEY }],
    ['flag is not the literal true', { GA_USER_ID_ENABLED: '1', GA_USER_ID_SECRET: KEY }],
    ['key unset', { GA_USER_ID_ENABLED: 'true' }],
    ['key blank', { GA_USER_ID_ENABLED: 'true', GA_USER_ID_SECRET: '   ' }],
    ['key shorter than 32 characters', { GA_USER_ID_ENABLED: 'true', GA_USER_ID_SECRET: 'k'.repeat(31) }],
  ])('returns null when %s', (_label, env) => {
    expect(analyticsUserId(MEMBER_A, env as NodeJS.ProcessEnv)).toBeNull();
  });

  it('accepts the flag in any letter case with surrounding spaces', () => {
    expect(analyticsUserId(MEMBER_A, { ...ON, GA_USER_ID_ENABLED: ' TRUE ' })).toMatch(/^[0-9a-f]{64}$/);
  });
});
