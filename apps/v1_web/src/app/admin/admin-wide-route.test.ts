import { describe, expect, it } from 'vitest';
import { isWideAdminRoute } from './_gate';

// 대회와 정규 리그 상세의 모든 탭은 동일한 본문 폭을 유지해 탭 전환 시 좌우 점프를 막는다.
describe('isWideAdminRoute', () => {
  it('정규 리그 일정 탭도 다른 탭과 같은 기본 폭을 유지한다 (폭 점프 제거)', () => {
    expect(isWideAdminRoute('/admin/league-matches/lg-1/schedule')).toBe(false);
    expect(isWideAdminRoute('/admin/league-matches/lg-1/schedule/edit')).toBe(false);
    expect(isWideAdminRoute('/admin/league-matches/lg-1/overview')).toBe(false);
    expect(isWideAdminRoute('/admin/league-matches/lg-1/edit')).toBe(false);
  });

  it('대회 상세의 개요·신청·대진 탭은 모두 같은 기본 폭을 유지한다', () => {
    expect(isWideAdminRoute('/admin/tournaments/abc-123')).toBe(false);
    expect(isWideAdminRoute('/admin/tournaments/abc-123/overview')).toBe(false);
    expect(isWideAdminRoute('/admin/tournaments/abc-123/bracket')).toBe(false);
    expect(isWideAdminRoute('/admin/tournaments/abc-123/bracket/groups')).toBe(false);
    expect(isWideAdminRoute('/admin/tournaments/abc-123/registrations')).toBe(false);
    expect(isWideAdminRoute('/admin/tournaments/abc-123/bracketing')).toBe(false);
  });

  it('경로를 모르면 기본 폭을 쓴다', () => {
    expect(isWideAdminRoute(null)).toBe(false);
    expect(isWideAdminRoute('/admin')).toBe(false);
  });
});
