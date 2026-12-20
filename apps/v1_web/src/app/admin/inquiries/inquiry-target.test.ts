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

  it('식별자는 주소에 안전하게 넣는다', () => {
    expect(inquiryTargetLink('user', 'a/b?c')?.href).toBe('/admin/users/a%2Fb%3Fc');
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
