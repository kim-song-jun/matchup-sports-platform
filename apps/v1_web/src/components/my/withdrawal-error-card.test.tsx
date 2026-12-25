import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WithdrawalErrorCard } from './withdrawal-error-card';

const EMAIL_PATH_LINK = '계정 삭제 요청 방법 보기';
const CREATED_LINK = '내가 만든 매치 보기';
const JOINED_LINK = '참여한 매치 보기';

describe('WithdrawalErrorCard', () => {
  it('team authority: sends the user to their teams and hides the e-mail deletion route', () => {
    render(<WithdrawalErrorCard error={{ code: 'WITHDRAWAL_BLOCKED_TEAM_AUTHORITY', message: '서버 안내' }} />);

    expect(screen.getByRole('alert')).toHaveTextContent('팀 관리 권한을 먼저 넘겨 주세요');
    expect(screen.getByRole('link', { name: '내 팀 보기' })).toHaveAttribute('href', '/my/teams');
    expect(screen.queryByRole('link', { name: EMAIL_PATH_LINK })).not.toBeInTheDocument();
  });

  it.each([
    ['a host', ['host'], [[CREATED_LINK, '/my/matches/created']]],
    ['a participant', ['participant'], [[JOINED_LINK, '/my/matches/joined']]],
    ['a host and a participant', ['host', 'participant'], [[CREATED_LINK, '/my/matches/created'], [JOINED_LINK, '/my/matches/joined']]],
  ])('ongoing match as %s: links only to the list(s) that hold the match and hides the e-mail deletion route', (_name, roles, expected) => {
    render(<WithdrawalErrorCard error={{ code: 'WITHDRAWAL_BLOCKED_ACTIVE_MATCH', message: '서버 안내', details: { roles } }} />);

    expect(screen.getByRole('alert')).toHaveTextContent('진행 중인 매치를 먼저 정리해 주세요');
    expect(screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual(expected);
  });

  it.each([
    ['ADMIN_WITHDRAWAL_FORBIDDEN', '운영자 권한을 먼저 해제해 주세요'],
    ['SOMETHING_ELSE', '탈퇴 요청을 접수하지 못했어요'],
  ])('%s: nothing on the app clears it, so the e-mail deletion route stays the way out', (code, title) => {
    render(<WithdrawalErrorCard error={{ code, message: '서버 안내' }} />);

    expect(screen.getByRole('alert')).toHaveTextContent(title);
    expect(screen.getByRole('link', { name: EMAIL_PATH_LINK })).toHaveAttribute('href', '/account-deletion');
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});
