/**
 * 팀 상세에서 상단 이미지만 바꿔도 수정 API 는 프로필 전체를 받는다 — 지금 값을 그대로 싣고 이미지만 바뀌어야 한다.
 */
import { describe, expect, it } from 'vitest';
import type { V1TeamDetail } from '@/types/api';
import { buildCoverOnlyUpdatePayload } from './teams-form-client';

function detail(overrides: Record<string, unknown> = {}): V1TeamDetail {
  return {
    teamId: 'team-1',
    name: '성수 풋살 크루',
    version: 'v7',
    membersVisibilityEnabled: true,
    recordsVisibilityEnabled: false,
    sport: { sportId: 'sport-futsal', name: '풋살' },
    region: { regionId: 'region-seongdong', name: '성동구', parentName: '서울' },
    memberCount: 9,
    profile: {
      logoUrl: '/images/team-logos/team-logo-03.jpg',
      coverImageUrl: null,
      introduction: '매주 목요일에 모여요',
      activityAreaText: null,
      activityDays: ['thu'],
      activityFrequency: 'weekly_1',
      activityTimeSlots: ['evening'],
      activityTypes: ['regular_meetup'],
      activityMemo: '성수 체육관',
      skillLevelText: '초보-중수',
      minLevel: { code: 'novice' },
      maxLevel: { code: 'intermediate' },
      levelLabel: '초보-중수',
      genderRule: '성별 무관',
      joinPolicy: 'approval_required',
      memberGoalCount: 24,
      membershipFee: null,
    },
    ...overrides,
  } as unknown as V1TeamDetail;
}

describe('buildCoverOnlyUpdatePayload', () => {
  it('상단 이미지만 바꾸고 나머지 프로필은 저장된 값 그대로 싣는다', () => {
    const payload = buildCoverOnlyUpdatePayload(detail(), '/uploads/2026/12/new-cover.png');
    expect(payload).toMatchObject({
      sportId: 'sport-futsal',
      regionId: 'region-seongdong',
      name: '성수 풋살 크루',
      logoUrl: '/images/team-logos/team-logo-03.jpg',
      coverImageUrl: '/uploads/2026/12/new-cover.png',
      introduction: '매주 목요일에 모여요',
      activityDays: ['thu'],
      activityFrequency: 'weekly_1',
      activityTimeSlots: ['evening'],
      activityTypes: ['regular_meetup'],
      activityMemo: '성수 체육관',
      skillLevelText: '초보-중수',
      minLevelCode: 'novice',
      maxLevelCode: 'intermediate',
      genderRule: '성별 무관',
      joinPolicy: 'approval_required',
      memberGoalCount: 24,
      version: 'v7',
      membersVisibilityEnabled: true,
      recordsVisibilityEnabled: false,
    });
  });

  it('null 이면 상단 이미지를 비운다(기본 로고 배경으로 되돌리기)', () => {
    const withCover = detail({ profile: { ...detail().profile, coverImageUrl: '/uploads/old.png' } });
    expect(buildCoverOnlyUpdatePayload(withCover, null)?.coverImageUrl).toBeNull();
  });

  it('레벨·정원을 화면용 값으로 다시 만들지 않는다 — 레벨 미설정·정원 미정은 그대로 비워 둔다', () => {
    const bare = detail({
      profile: { ...detail().profile, skillLevelText: null, levelLabel: null, minLevel: null, maxLevel: null, memberGoalCount: null },
    });
    expect(buildCoverOnlyUpdatePayload(bare, '/uploads/new.png')).toMatchObject({
      skillLevelText: null,
      minLevelCode: null,
      maxLevelCode: null,
      memberGoalCount: null,
    });
  });

  it('모집을 닫은 팀은 닫힌 채로 보낸다', () => {
    const closed = detail({ profile: { ...detail().profile, joinPolicy: 'closed' } });
    expect(buildCoverOnlyUpdatePayload(closed, '/uploads/new.png')?.joinPolicy).toBe('closed');
  });

  it('활동 지역이 없거나 버전을 모르면 보내지 않는다', () => {
    expect(buildCoverOnlyUpdatePayload(detail({ region: null }), '/uploads/new.png')).toBeNull();
    expect(buildCoverOnlyUpdatePayload(detail({ version: undefined }), '/uploads/new.png')).toBeNull();
  });
});
