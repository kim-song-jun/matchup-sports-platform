import { describe, expect, it } from 'vitest';
import { isWideAdminRoute } from './_gate';

// 폭 상한을 푸는 화면은 명시적으로 고른 것만이어야 한다 — 정규식을 느슨하게 바꾸면
// 폼·문단 화면까지 넓어져 한 줄이 길어지고 읽기 어려워진다.
describe('isWideAdminRoute', () => {
  it('정규 리그 다열 일정 화면에서만 폭을 푼다', () => {
    expect(isWideAdminRoute('/admin/league-matches/lg-1/schedule')).toBe(true);
    expect(isWideAdminRoute('/admin/league-matches/lg-1/schedule/edit')).toBe(true);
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
