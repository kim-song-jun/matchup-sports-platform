import { describe, expect, it } from 'vitest';
import {
  buildReportHref,
  parseReportTarget,
  reportActionLabel,
  reportDefaultTitle,
  reportTargetSubLabel,
  type ReportTarget,
} from './report-target';

function queryOf(href: string): Record<string, string> {
  return Object.fromEntries(new URL(href, 'https://teameet.invalid').searchParams);
}

describe('report target address contract', () => {
  const targets: ReportTarget[] = [
    { type: 'user', id: 'user-1' },
    { type: 'team', id: 'team-1' },
    { type: 'match', id: 'match-1' },
    { type: 'team_match', id: 'tm-1' },
    { type: 'user', id: 'reviewer-1', from: 'review' },
  ];

  it.each(targets)('buildReportHref → parseReportTarget returns the same target for $type', (target) => {
    expect(parseReportTarget(queryOf(buildReportHref(target)))).toEqual(target);
  });

  it('builds a link into the inquiry form that carries only the report contract keys', () => {
    const href = buildReportHref({ type: 'match', id: 'm 1' });
    expect(href.startsWith('/my/inquiries/new?')).toBe(true);
    expect(queryOf(href)).toEqual({ category: 'report', relatedType: 'match', relatedId: 'm 1' });
  });

  it.each([
    ['not a report', { category: 'account', relatedType: 'user', relatedId: 'u1' }],
    ['no category', { relatedType: 'user', relatedId: 'u1' }],
    ['a related type the form cannot name', { category: 'report', relatedType: 'tournament', relatedId: 't1' }],
    ['no related id', { category: 'report', relatedType: 'user' }],
    ['an empty related id', { category: 'report', relatedType: 'user', relatedId: '' }],
    ['an id with path characters', { category: 'report', relatedType: 'user', relatedId: '../admin' }],
    ['an id longer than the server limit', { category: 'report', relatedType: 'user', relatedId: 'a'.repeat(81) }],
    ['repeated keys', { category: 'report', relatedType: ['user', 'team'], relatedId: 'u1' }],
  ])('rejects %s', (_name, query) => {
    expect(parseReportTarget(query)).toBeNull();
  });

  it.each(['match', 'team_match'] as const)('ignores from=review on a %s — reviews only point at users and teams', (type) => {
    const query = { category: 'report', relatedType: type, relatedId: 'x-1', from: 'review' };
    expect(parseReportTarget(query)).toEqual({ type, id: 'x-1' });
    expect(reportActionLabel(parseReportTarget(query) as ReportTarget)).not.toBe('이 후기 신고하기');
  });

  it.each(['user', 'team'] as const)('keeps from=review on a %s', (type) => {
    expect(parseReportTarget({ category: 'report', relatedType: type, relatedId: 'x-1', from: 'review' })).toEqual({ type, id: 'x-1', from: 'review' });
  });

  it('accepts an id at the server limit and ignores an unknown "from"', () => {
    const id = 'a'.repeat(80);
    expect(parseReportTarget({ category: 'report', relatedType: 'team', relatedId: id, from: 'profile' })).toEqual({ type: 'team', id });
  });
});

describe('report copy', () => {
  it('names the thing being reported in the menu item', () => {
    expect(reportActionLabel({ type: 'user', id: 'u' })).toBe('이 사용자 신고하기');
    expect(reportActionLabel({ type: 'team_match', id: 't' })).toBe('이 팀매치 신고하기');
    expect(reportActionLabel({ type: 'user', id: 'u', from: 'review' })).toBe('이 후기 신고하기');
  });

  it('tells the form where the report was opened from', () => {
    expect(reportTargetSubLabel({ type: 'user', id: 'u' })).toBe('사용자 · 프로필에서 신고');
    expect(reportTargetSubLabel({ type: 'user', id: 'u', from: 'review' })).toBe('사용자 · 후기에서 신고');
  });

  it('keeps the prefilled title inside the 80 character server limit for long names', () => {
    const long = '가'.repeat(120);
    expect(reportDefaultTitle({ type: 'match', id: 'm' }, long)).toHaveLength(80);
    expect(reportDefaultTitle({ type: 'match', id: 'm' }, long).endsWith(' 신고')).toBe(true);
    expect(reportDefaultTitle({ type: 'user', id: 'u', from: 'review' }, long)).toHaveLength(80);
    expect(reportDefaultTitle({ type: 'user', id: 'u' }, '민수')).toBe('민수 신고');
  });
});
