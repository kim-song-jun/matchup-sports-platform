import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WithdrawalErrorCard } from './withdrawal-error-card';

const EMAIL_PATH_LINK = '계정 삭제 요청 방법 보기';

describe('WithdrawalErrorCard', () => {
  it.each([
    ['WITHDRAWAL_BLOCKED_TEAM_AUTHORITY', '팀 관리 권한을 먼저 넘겨 주세요', '내 팀 보기', '/my/teams'],
    ['WITHDRAWAL_BLOCKED_ACTIVE_MATCH', '진행 중인 매치를 먼저 정리해 주세요', '매치 보기', '/my/matches/joined'],
  ])('%s: sends the user to the screen that clears the blocker and hides the e-mail deletion route', (code, title, label, href) => {
    render(<WithdrawalErrorCard error={{ code, message: '서버 안내' }} />);

    expect(screen.getByRole('alert')).toHaveTextContent(title);
    expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', href);
    expect(screen.queryByRole('link', { name: EMAIL_PATH_LINK })).not.toBeInTheDocument();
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
