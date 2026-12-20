import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSavedRedirectPath, saveRedirectPath } from '@/lib/session-storage';
import { SignupCompletePageView } from './auth-page';
import { getSignupCompleteViewModel } from './auth.view-model';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>,
}));

describe('가입 완료 화면의 「나중에 설정하기」', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    router.replace.mockReset();
  });

  const skip = () => screen.getByRole('link', { name: '나중에 설정하기' });

  it('가입 전에 가려던 곳이 있으면 홈이 아니라 그곳으로 보내고 저장값을 비운다', () => {
    saveRedirectPath('/tournaments/t1/my');
    render(<SignupCompletePageView model={getSignupCompleteViewModel()} />);

    fireEvent.click(skip());

    expect(router.replace).toHaveBeenCalledWith('/tournaments/t1/my');
    expect(getSavedRedirectPath()).toBeNull();
  });

  it('가려던 곳이 없으면 홈으로 보낸다', () => {
    render(<SignupCompletePageView model={getSignupCompleteViewModel()} />);

    fireEvent.click(skip());

    expect(router.replace).toHaveBeenCalledWith('/home');
  });

  it('새 탭으로 열기 같은 수정 클릭은 가로채지 않는다', () => {
    saveRedirectPath('/tournaments/t1/my');
    render(<SignupCompletePageView model={getSignupCompleteViewModel()} />);

    fireEvent.click(skip(), { metaKey: true });

    expect(router.replace).not.toHaveBeenCalled();
    expect(getSavedRedirectPath()).toBe('/tournaments/t1/my');
  });

  it('「운동 설정 시작하기」는 그대로 온보딩으로 가고 목적지는 온보딩 끝까지 남는다', () => {
    saveRedirectPath('/tournaments/t1/my');
    render(<SignupCompletePageView model={getSignupCompleteViewModel()} />);

    expect(screen.getByRole('link', { name: '운동 설정 시작하기' })).toHaveAttribute('href', '/onboarding/sport');
    fireEvent.click(screen.getByRole('link', { name: '운동 설정 시작하기' }));

    expect(router.replace).not.toHaveBeenCalled();
    expect(getSavedRedirectPath()).toBe('/tournaments/t1/my');
  });
});
