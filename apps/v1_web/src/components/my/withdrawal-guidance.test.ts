import { describe, expect, it } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import { getWithdrawalErrorGuidance } from './withdrawal-guidance';

const CREATED = { href: '/my/matches/created', label: '내가 만든 매치 보기' };
const JOINED = { href: '/my/matches/joined', label: '참여한 매치 보기' };

function apiError(code: string, details: unknown = null) {
  return new V1ApiError({
    status: 'error',
    statusCode: 409,
    code,
    message: '서버 안내',
    details,
    timestamp: '2026-09-08T00:00:00.000Z',
  });
}

describe('getWithdrawalErrorGuidance', () => {
  it.each([
    ['WITHDRAWAL_BLOCKED_TEAM_AUTHORITY', '팀 관리 권한을 먼저 넘겨 주세요', [{ href: '/my/teams', label: '내 팀 보기' }]],
    ['ADMIN_WITHDRAWAL_FORBIDDEN', '운영자 권한을 먼저 해제해 주세요', []],
  ])('maps %s to an actionable title and the place that clears it', (code, title, resolve) => {
    expect(getWithdrawalErrorGuidance(apiError(code))).toEqual({ title, message: '서버 안내', resolve });
  });

  describe('WITHDRAWAL_BLOCKED_ACTIVE_MATCH sends the user to the list that holds the blocking match', () => {
    const title = '진행 중인 매치를 먼저 정리해 주세요';

    it.each([
      ['a host only: the match is on the created list, which the joined list does not show', ['host'], [CREATED]],
      ['a participant only', ['participant'], [JOINED]],
      ['both', ['host', 'participant'], [CREATED, JOINED]],
    ])('%s', (_name, roles, resolve) => {
      expect(getWithdrawalErrorGuidance(apiError('WITHDRAWAL_BLOCKED_ACTIVE_MATCH', { roles }))).toEqual({
        title,
        message: '서버 안내',
        resolve,
      });
    });

    it.each([
      ['no details', null],
      ['details without roles', {}],
      ['an empty role list', { roles: [] }],
      ['roles it does not know', { roles: ['spectator'] }],
      ['roles that are not a list', { roles: 'host' }],
    ])('points at both lists for %s instead of guessing one', (_name, details) => {
      expect(getWithdrawalErrorGuidance(apiError('WITHDRAWAL_BLOCKED_ACTIVE_MATCH', details)).resolve).toEqual([CREATED, JOINED]);
    });
  });

  it('keeps an honest fallback for an unknown failure', () => {
    expect(getWithdrawalErrorGuidance(new Error('네트워크 오류'))).toEqual({
      title: '탈퇴 요청을 접수하지 못했어요',
      message: '네트워크 오류',
      resolve: [],
    });
  });
});
