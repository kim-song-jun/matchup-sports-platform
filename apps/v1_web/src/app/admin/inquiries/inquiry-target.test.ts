import { describe, expect, it } from 'vitest';
import { inquiryTargetLink } from './inquiry-target';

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
