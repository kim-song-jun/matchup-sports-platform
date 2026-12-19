import { describe, expect, it } from 'vitest';
import { adminActionLabel, adminTargetTypeLabel } from './admin-labels';

describe('audit labels for bracket templates', () => {
  it('names the template apply action instead of showing the raw code', () => {
    expect(adminActionLabel('tournament.bracket.template.apply')).toBe('대진 템플릿 적용');
  });
});

describe('audit labels for ad campaigns', () => {
  it.each([
    ['ad_campaign.create', '광고 초안 생성'],
    ['ad_campaign.update', '광고 수정'],
    ['ad_campaign.publish', '광고 게시'],
    ['ad_campaign.stop', '광고 중단'],
  ])('names the action %s for the operator', (action, label) => {
    expect(adminActionLabel(action)).toBe(label);
  });

  it('names the target type, and still shows an unknown code as it is', () => {
    expect(adminTargetTypeLabel('ad_campaign')).toBe('광고 캠페인');
    expect(adminActionLabel('ad_campaign.archive')).toBe('ad_campaign.archive');
  });
});

describe('audit labels the source scan cannot see', () => {
  // These keys reach the audit writer through a forwarding helper or a template literal, so
  // admin-audit-label-coverage.test.ts does not find them.
  it.each([
    ['player.add', '선수 추가'],
    ['league_series.convert_independent', '독립 리그로 전환'],
    ['managed_terms.document.published', '약관 문서 게시'],
    ['managed_terms.document.archived', '약관 문서 보관'],
    ['tournament.stages.fixture.remove', '단계 경기 제거'],
    ['tournament.stages.fixture.replay', '단계 경기 재생성'],
    ['tournament.stages.fixture.restore', '단계 경기 복원'],
  ])('names the action %s', (action, label) => {
    expect(adminActionLabel(action)).toBe(label);
  });

  it('names the action and target the alpha audit screen showed in English', () => {
    expect(adminActionLabel('tournament.bracket.fixture.update')).toBe('대진 경기 수정');
    expect(adminTargetTypeLabel('tournament_slot')).toBe('대진 슬롯');
  });
});
