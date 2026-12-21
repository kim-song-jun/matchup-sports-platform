import { describe, expect, it } from 'vitest';
import { inquiryTargetLink, inquiryTargetReference, reviewAuthorLinks } from './inquiry-target';

describe('inquiryTargetLink', () => {
  it.each([
    ['user', '/admin/users/id-1', '사용자'],
    ['team', '/admin/teams/id-1', '팀'],
    ['match', '/admin/matches/id-1', '매치'],
    ['team_match', '/admin/team-matches/id-1', '팀매치'],
  ] as const)('%s 는 어드민 상세로 잇는다', (type, href, label) => {
    expect(inquiryTargetLink(type, 'id-1')).toEqual({ href, label });
  });

  it.each(['.', '..', 'a/b', 'a?b', '../admin', 'a b', 'a'.repeat(81)])('경로로 쓸 수 없는 식별자 %j 는 링크를 만들지 않는다', (id) => {
    expect(inquiryTargetLink('user', id)).toBeNull();
  });

  it('식별자의 하이픈·밑줄·길이 상한(80)은 그대로 받는다', () => {
    expect(inquiryTargetLink('team', 'a_b-1')?.href).toBe('/admin/teams/a_b-1');
    expect(inquiryTargetLink('team', 'a'.repeat(80))).not.toBeNull();
  });

  it.each(['payment', 'registration', 'team_contact', 'tournament'] as const)('어드민 상세로 이을 수 없는 %s 는 링크가 없다', (type) => {
    expect(inquiryTargetLink(type, 'id-1')).toBeNull();
  });

  it('대상이 없거나 식별자가 비면 링크가 없다', () => {
    expect(inquiryTargetLink(null, null)).toBeNull();
    expect(inquiryTargetLink('user', null)).toBeNull();
    expect(inquiryTargetLink('user', '')).toBeNull();
  });
});

describe('inquiryTargetReference', () => {
  it('후기는 어드민 화면이 없어 링크 대신 식별자를 알려 준다', () => {
    expect(inquiryTargetLink('review', 'rev-1')).toBeNull();
    expect(inquiryTargetReference('review', 'rev-1')).toEqual({ label: '후기', id: 'rev-1' });
  });

  it.each(['.', '..', 'a/b', 'a b', '<b>x</b>', 'a'.repeat(81), ''])('식별자 %j 는 보여 주지 않는다', (id) => {
    expect(inquiryTargetReference('review', id)).toBeNull();
  });

  it.each(['user', 'team', 'match', 'team_match', 'payment', 'team_contact'] as const)('후기가 아닌 %s 는 식별자만 따로 보여 주지 않는다', (type) => {
    expect(inquiryTargetReference(type, 'id-1')).toBeNull();
  });

  it('대상이 없으면 없다', () => {
    expect(inquiryTargetReference(null, null)).toBeNull();
    expect(inquiryTargetReference('review', null)).toBeNull();
  });
});

describe('reviewAuthorLinks', () => {
  const review = {
    reviewId: 'review-1',
    reviewerUser: { userId: 'user-5', name: '작성자' },
    reviewerTeam: { teamId: 'team-3', name: '작성 FC' },
  };

  it('후기를 쓴 사용자와 팀의 어드민 상세로 잇는다', () => {
    expect(reviewAuthorLinks(review)).toEqual([
      { label: '후기 작성자 작성자', href: '/admin/users/user-5' },
      { label: '후기 작성 팀 작성 FC', href: '/admin/teams/team-3' },
    ]);
  });

  it('팀이 없으면 사용자 링크만, 후기를 못 찾았으면 링크가 없다', () => {
    expect(reviewAuthorLinks({ ...review, reviewerTeam: null })).toEqual([{ label: '후기 작성자 작성자', href: '/admin/users/user-5' }]);
    expect(reviewAuthorLinks(null)).toEqual([]);
  });

  it('경로로 쓸 수 없는 식별자는 그 링크만 뺀다', () => {
    const links = reviewAuthorLinks({ ...review, reviewerUser: { userId: '../admin', name: null }, reviewerTeam: { teamId: 'team-3', name: '작성 FC' } });
    expect(links).toEqual([{ label: '후기 작성 팀 작성 FC', href: '/admin/teams/team-3' }]);
  });
});
